import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { RemoteServerApi } from '../src/services/api'
import {
  IAM_REDIRECT_URI,
  IAM_REDIRECT_URI_IOS,
  IamLoginChannel,
  IamLoginError,
  base64UrlEncode,
  buildAuthorizeUrl,
  createIamAttempt,
  iamRedirectUriFor,
  isIamCallbackUrl,
  parseIamCallback,
} from '../src/services/login'
import type { DeviceIdentity } from '../src/types'

const mocks = vi.hoisted(() => ({
  register: vi.fn(async () => ({ credentials: { account: 'iam-account' } })),
}))

vi.mock('expo-crypto', () => ({
  CryptoDigestAlgorithm: { SHA256: 'SHA-256' },
  getRandomBytes: (byteCount: number) => new Uint8Array(byteCount).fill(7),
  digestStringAsync: async () => 'aa'.repeat(32),
}))

vi.mock('../src/services/server-session', () => ({
  serverSession: { registerWithAccountToken: mocks.register },
}))

const identity: DeviceIdentity = {
  deviceId: '0198abc0-1234-7abc-8123-123456789abc',
  name: 'Phone · DSH Remote',
  platform: 'android',
  publicKey: 'A'.repeat(43),
  privateKey: 'B'.repeat(43),
}

const iamConfig = {
  clientId: 'dsh-remote-mobile',
  authorizeEndpoint: 'https://iam.example.com/api/oidc/authorize',
  scope: 'openid profile email',
}

function fakeApi(overrides: {
  authConfig?: () => Promise<unknown>
  exchangeIamOidc?: () => Promise<unknown>
} = {}) {
  return {
    authConfig: vi.fn(overrides.authConfig ?? (async () => ({ oidc: iamConfig }))),
    exchangeIamOidc: vi.fn(overrides.exchangeIamOidc ?? (async () => ({ token: 't'.repeat(32), account: 'iam-account', expiresAt: 1 }))),
  } as unknown as RemoteServerApi
}

const crypto = {
  randomBytes: (byteCount: number) => new Uint8Array(byteCount).fill(7),
  sha256: async () => new Uint8Array(32).fill(0xaa),
}

describe('IAM OIDC Android sign-in', () => {
  beforeEach(() => {
    mocks.register.mockClear()
  })

  it('derives PKCE verifier, S256 challenge, state and nonce for every attempt', async () => {
    const { attempt, challenge } = await createIamAttempt(iamConfig, crypto)
    expect(attempt.redirectUri).toBe(IAM_REDIRECT_URI)
    expect(attempt.scope).toBe('openid profile email')
    expect(attempt.verifier).toHaveLength(43)
    expect(attempt.state).toHaveLength(22)
    expect(attempt.nonce).toHaveLength(22)
    expect(challenge).toHaveLength(43)
    expect(challenge).not.toBe(attempt.verifier)
    expect(base64UrlEncode(new Uint8Array([0xff, 0x00, 0x10]))).toBe('_wAQ')
  })

  it('builds the authorization request with the registered callback and S256 PKCE', async () => {
    const { attempt, challenge } = await createIamAttempt(iamConfig, crypto)
    const url = new URL(buildAuthorizeUrl(attempt, challenge))
    expect(url.origin + url.pathname).toBe('https://iam.example.com/api/oidc/authorize')
    expect(url.searchParams.get('response_type')).toBe('code')
    expect(url.searchParams.get('client_id')).toBe('dsh-remote-mobile')
    expect(url.searchParams.get('redirect_uri')).toBe('ruyiapp://auth/ruyiapk/callback')
    expect(url.searchParams.get('scope')).toBe('openid profile email')
    expect(url.searchParams.get('state')).toBe(attempt.state)
    expect(url.searchParams.get('nonce')).toBe(attempt.nonce)
    expect(url.searchParams.get('code_challenge')).toBe(challenge)
    expect(url.searchParams.get('code_challenge_method')).toBe('S256')
  })

  it('accepts the registered custom scheme from query or fragment and rejects everything else', () => {
    expect(parseIamCallback('ruyiapp://auth/ruyiapk/callback?code=c1&state=s1')).toEqual({ code: 'c1', state: 's1' })
    expect(parseIamCallback('ruyiapp://auth/ruyiapk/callback#code=c2&state=s2')).toEqual({ code: 'c2', state: 's2' })
    expect(parseIamCallback('ruyiapp://auth/ruyiapk/callback?error=access_denied&error_description=denied')).toEqual({
      error: 'access_denied',
      errorDescription: 'denied',
    })
    expect(parseIamCallback('ruyiapp://auth/ruyiapk/other?code=c1')).toBeNull()
    expect(parseIamCallback('dshgo://auth/callback?code=c1')).toBeNull()
    expect(parseIamCallback('ruyiapp://auth/ruyiapk/callback')).toBeNull()
  })

  it('routes iOS builds through the ruyiappios callback without changing Android', async () => {
    expect(iamRedirectUriFor('ios')).toBe(IAM_REDIRECT_URI_IOS)
    expect(iamRedirectUriFor('android')).toBe(IAM_REDIRECT_URI)
    const { attempt, challenge } = await createIamAttempt(iamConfig, crypto, IAM_REDIRECT_URI_IOS)
    expect(attempt.redirectUri).toBe(IAM_REDIRECT_URI_IOS)
    const url = new URL(buildAuthorizeUrl(attempt, challenge))
    expect(url.searchParams.get('redirect_uri')).toBe(IAM_REDIRECT_URI_IOS)
    const callback = 'ruyiappios://auth/ruyiapk/callback?code=c9&state=s9'
    expect(parseIamCallback(callback)).toEqual({ code: 'c9', state: 's9' })
    expect(isIamCallbackUrl(callback)).toBe(true)
    expect(isIamCallbackUrl('ruyiapp://auth/ruyiapk/callback?code=c9&state=s9')).toBe(true)
    expect(isIamCallbackUrl('dshgo://auth/callback?code=c9')).toBe(false)
  })

  it('prepares a browser URL and refuses when the relay does not advertise IAM', async () => {
    const channel = new IamLoginChannel(crypto)
    const context = { baseUrl: 'https://relay.example.com', identity, publicApi: fakeApi() }
    const url = await channel.prepare(context)
    expect(url).toContain('code_challenge_method=S256')
    expect(url).toContain(encodeURIComponent('ruyiapp://auth/ruyiapk/callback'))

    const unavailable = new IamLoginChannel(crypto)
    await expect(unavailable.prepare({
      baseUrl: 'https://relay.example.com',
      identity,
      publicApi: fakeApi({ authConfig: async () => ({ oidc: null }) }),
    })).rejects.toMatchObject({ code: 'IAM_NOT_CONFIGURED' })
  })

  it('exchanges a matching callback for an account session and registers the device', async () => {
    const channel = new IamLoginChannel(crypto)
    const api = fakeApi()
    const context = { baseUrl: 'https://relay.example.com', identity, publicApi: api }
    await channel.prepare(context)
    // Read the attempt the channel stored so the callback carries its state.
    const state = (channel as unknown as { pending: { attempt: { state: string } } }).pending.attempt.state
    const outcome = await channel.complete(context, `ruyiapp://auth/ruyiapk/callback?code=one-time-code&state=${state}`)
    expect(outcome).toEqual({ account: 'iam-account', loginMethod: 'iam' })
    expect(api.exchangeIamOidc).toHaveBeenCalledWith({
      code: 'one-time-code',
      codeVerifier: expect.any(String),
      redirectUri: 'ruyiapp://auth/ruyiapk/callback',
      nonce: expect.any(String),
    })
    expect(mocks.register).toHaveBeenCalledWith('https://relay.example.com', identity, 't'.repeat(32), 'iam-account')
  })

  it('rejects a mismatched state, a denied authorization and a lost attempt', async () => {
    const context = { baseUrl: 'https://relay.example.com', identity, publicApi: fakeApi() }

    const rejected = new IamLoginChannel(crypto)
    await rejected.prepare(context)
    await expect(rejected.complete(context, 'ruyiapp://auth/ruyiapk/callback?code=c&state=other'))
      .rejects.toMatchObject({ code: 'IAM_LOGIN_INVALID' })

    const denied = new IamLoginChannel(crypto)
    await denied.prepare(context)
    await expect(denied.complete(context, 'ruyiapp://auth/ruyiapk/callback?error=access_denied'))
      .rejects.toMatchObject({ code: 'IAM_LOGIN_DENIED' })

    const orphan = new IamLoginChannel(crypto)
    await expect(orphan.complete(context, 'ruyiapp://auth/ruyiapk/callback?code=c&state=s'))
      .rejects.toBeInstanceOf(IamLoginError)
    await expect(orphan.complete(context, 'ruyiapp://auth/ruyiapk/callback?code=c&state=s'))
      .rejects.toMatchObject({ code: 'IAM_LOGIN_INTERRUPTED' })
  })
})
