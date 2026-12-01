import type { PluginRouteDispatcher } from './plugin-route-bridge.js'

export interface PluginRouteConnectionLike {
  createSharedFetchHandler?(channel: '/api'): { fetch(request: Request, peer?: unknown): Promise<Response> }
  authenticatedUrl?(baseUrl: string): string
}

/** Resolve lazily: Connection may activate after the Remote plugin. */
export function createPluginRouteDispatcher(
  readConnection: () => PluginRouteConnectionLike | undefined,
  readPort: () => number | undefined,
  peer?: unknown,
): PluginRouteDispatcher {
  let cookie: string | undefined
  return async (route, body, signal) => {
    signal.throwIfAborted()
    const connection = readConnection()
    const handler = connection?.createSharedFetchHandler?.('/api')
    let response: Response
    if (handler !== undefined) {
      // The authenticated Remote channel has already admitted this peer. Invoke
      // the official local Fetch carrier, including on Desktop without HTTP.
      response = await withSignal(handler.fetch(new Request(`http://127.0.0.1/${route}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body ?? {}),
        signal,
      }), peer), signal)
      // A plugin may publish its route on the local web server instead of the
      // shared carrier. Retry once over the authenticated HTTP port only when
      // the carrier has no such route, so a real 404 from the plugin stays 404.
      if (response.status === 404) {
        response = await fetchOverPort(connection, readPort(), route, body, signal, () => cookie, next => { cookie = next })
          ?? response
      }
    } else {
      response = await fetchOverPort(connection, readPort(), route, body, signal, () => cookie, next => { cookie = next })
        ?? unavailable()
    }
    const text = await response.text()
    let json: unknown = null
    if (text !== '') {
      try { json = JSON.parse(text) } catch { json = text }
    }
    return { status: response.status, json }
  }
}

function unavailable(): Response {
  return new Response(JSON.stringify({ ok: false, error: { code: 'gateway/unavailable', message: 'The local plugin route carrier is unavailable.' } }), {
    status: 503,
    headers: { 'content-type': 'application/json' },
  })
}

/** Authenticated local HTTP fetch, shared by the carrier-less path and the 404 retry. */
async function fetchOverPort(
  connection: PluginRouteConnectionLike | undefined,
  port: number | undefined,
  route: string,
  body: unknown,
  signal: AbortSignal,
  readCookie: () => string | undefined,
  writeCookie: (value: string | undefined) => void,
): Promise<Response | undefined> {
  if (connection?.authenticatedUrl === undefined || typeof port !== 'number') return undefined
  const origin = `http://127.0.0.1:${port}`
  let cookie = readCookie()
  if (cookie === undefined) {
    const launch = await fetch(connection.authenticatedUrl(`${origin}/`), { redirect: 'manual', signal })
    const setCookie = typeof launch.headers.getSetCookie === 'function' ? launch.headers.getSetCookie() : []
    cookie = setCookie.map(item => item.split(';', 1)[0]).join('; ') || undefined
    writeCookie(cookie)
  }
  const response = await fetch(`${origin}/${route}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(cookie === undefined ? {} : { cookie }) },
    body: JSON.stringify(body ?? {}),
    signal,
  })
  if (response.status === 401) writeCookie(undefined)
  return response
}

function withSignal<T>(pending: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(signal.reason)
    signal.addEventListener('abort', onAbort, { once: true })
    if (signal.aborted) onAbort()
    void pending.then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort))
  })
}
