/**
 * IAM OIDC authorization-code helpers for the Android client.
 *
 * The flow mirrors the enterprise IAM contract the relay already speaks:
 *
 *   1. App builds `{authorizeEndpoint}?response_type=code&client_id=…&
 *      redirect_uri=…&scope=…&state=…&nonce=…&code_challenge=…&method=S256`
 *      and opens it in the system browser.
 *   2. IAM returns a one-time code to the custom scheme registered for this
 *      build: `ruyiapp://auth/ruyiapk/callback`.
 *   3. The relay (not the App) performs the token exchange with its
 *      `client_secret`; the App only presents `code` + `code_verifier`.
 *
 * This module is deliberately free of React Native and expo imports so the
 * protocol shape (PKCE, state handling, callback parsing) can be unit tested.
 */

/** Registered callback for this DSH Remote build; must match IAM and relay. */
export const IAM_REDIRECT_URI = 'ruyiapp://auth/ruyiapk/callback'
/**
 * iOS builds register their own scheme so the IAM build can coexist with the
 * original app: two installed apps cannot share one custom scheme reliably.
 */
export const IAM_REDIRECT_URI_IOS = 'ruyiappios://auth/ruyiapk/callback'
const IAM_CALLBACK_SCHEMES = ['ruyiapp:', 'ruyiappios:'] as const
export const IAM_SCOPE = 'openid profile email'

/** Callback registered for the platform this build runs on. */
export function iamRedirectUriFor(platform: string): string {
  return platform === 'ios' ? IAM_REDIRECT_URI_IOS : IAM_REDIRECT_URI
}

export interface IamAuthorizeConfig {
  clientId: string
  authorizeEndpoint: string
  scope?: string
}

/** One sign-in attempt: the verifier never leaves the device until exchange. */
export interface IamAttempt {
  clientId: string
  authorizeEndpoint: string
  scope: string
  state: string
  verifier: string
  nonce: string
  redirectUri: string
}

export interface IamCrypto {
  randomBytes(byteCount: number): Uint8Array
  sha256(text: string): Promise<Uint8Array>
}

export interface IamCallbackParams {
  code?: string
  state?: string
  error?: string
  errorDescription?: string
}

const BASE64URL_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'

/** RFC 4648 base64url without padding, implemented without a btoa dependency. */
export function base64UrlEncode(bytes: Uint8Array): string {
  let output = ''
  for (let index = 0; index < bytes.length; index += 3) {
    const a = bytes[index] ?? 0
    const b = bytes[index + 1]
    const c = bytes[index + 2]
    const hasB = b !== undefined
    const hasC = c !== undefined
    output += BASE64URL_ALPHABET[a >> 2]
    output += BASE64URL_ALPHABET[((a & 0x03) << 4) | ((b ?? 0) >> 4)]
    if (hasB) output += BASE64URL_ALPHABET[(((b ?? 0) & 0x0f) << 2) | ((c ?? 0) >> 6)]
    if (hasC) output += BASE64URL_ALPHABET[(c ?? 0) & 0x3f]
  }
  return output
}

/** Build state/nonce/verifier and the S256 challenge for one attempt. */
export async function createIamAttempt(
  config: IamAuthorizeConfig,
  crypto: IamCrypto,
  redirectUri: string = IAM_REDIRECT_URI,
): Promise<{ attempt: IamAttempt; challenge: string }> {
  const verifier = base64UrlEncode(crypto.randomBytes(32))
  const challenge = base64UrlEncode(await crypto.sha256(verifier))
  const state = base64UrlEncode(crypto.randomBytes(16))
  const nonce = base64UrlEncode(crypto.randomBytes(16))
  return {
    attempt: {
      clientId: config.clientId,
      authorizeEndpoint: config.authorizeEndpoint,
      scope: config.scope ?? IAM_SCOPE,
      state,
      verifier,
      nonce,
      redirectUri,
    },
    challenge,
  }
}

/** Authorization request. Parameter order is stable so logs stay comparable. */
export function buildAuthorizeUrl(attempt: IamAttempt, challenge: string): string {
  const url = new URL(attempt.authorizeEndpoint)
  const params = url.searchParams
  params.set('response_type', 'code')
  params.set('client_id', attempt.clientId)
  params.set('redirect_uri', attempt.redirectUri)
  params.set('scope', attempt.scope)
  params.set('state', attempt.state)
  params.set('nonce', attempt.nonce)
  params.set('code_challenge', challenge)
  params.set('code_challenge_method', 'S256')
  return url.toString()
}

/**
 * Accept the registered callback only. IAM can deliver parameters in the
 * query string or the fragment, so both are read; the fragment never overrides
 * a query value.
 */
export function parseIamCallback(raw: string): IamCallbackParams | null {
  let parsed: URL
  try {
    parsed = new URL(raw)
  } catch {
    return null
  }
  if (!IAM_CALLBACK_SCHEMES.includes(parsed.protocol as (typeof IAM_CALLBACK_SCHEMES)[number])) return null
  if (parsed.hostname !== 'auth') return null
  if (parsed.pathname.replace(/\/+$/, '') !== '/ruyiapk/callback') return null

  const values = new Map<string, string>()
  for (const [key, value] of new URLSearchParams(parsed.search)) values.set(key, value)
  if (parsed.hash.length > 1) {
    for (const [key, value] of new URLSearchParams(parsed.hash.slice(1))) {
      if (!values.has(key)) values.set(key, value)
    }
  }

  const code = values.get('code')
  const state = values.get('state')
  const error = values.get('error')
  const errorDescription = values.get('error_description')
  if (code === undefined && error === undefined && state === undefined) return null
  return {
    ...(code === undefined ? {} : { code }),
    ...(state === undefined ? {} : { state }),
    ...(error === undefined ? {} : { error }),
    ...(errorDescription === undefined ? {} : { errorDescription }),
  }
}

export function isIamCallbackUrl(raw: string): boolean {
  return parseIamCallback(raw) !== null
}
