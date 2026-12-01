/**
 * IAM OIDC sign-in channel for the Android client.
 *
 * Prepare opens the enterprise authorization page in the system browser; the
 * browser returns a one-time code to `ruyiapp://auth/ruyiapk/callback`, and
 * completion hands that code plus the local PKCE verifier to the relay. The
 * relay owns the client secret and returns a normal account session, so the
 * device registration path is identical to password / OAuth sign-in.
 */
import { serverSession } from '../server-session'
import type { LoginChannelContext, LoginOutcome } from './types'
import { IAM_REDIRECT_URI, buildAuthorizeUrl, createIamAttempt, parseIamCallback } from './iam-flow'
import type { IamAttempt, IamCrypto } from './iam-flow'

export type IamLoginFailureCode =
  | 'IAM_NOT_CONFIGURED'
  | 'IAM_LOGIN_INVALID'
  | 'IAM_LOGIN_DENIED'
  | 'IAM_LOGIN_INTERRUPTED'

export class IamLoginError extends Error {
  constructor(readonly code: IamLoginFailureCode, message: string) {
    super(message)
    this.name = 'IamLoginError'
  }
}

export class IamLoginChannel {
  private pending?: { attempt: IamAttempt; baseUrl: string }

  constructor(private crypto?: IamCrypto) {}

  /**
   * expo-crypto is loaded lazily: the static import pulls a native module into
   * every bundle that only needs the channel type, which breaks plain Node test
   * runs. Callers may also inject their own crypto (tests, future platforms).
   */
  private async cryptoFor(): Promise<IamCrypto> {
    if (this.crypto !== undefined) return this.crypto
    const { expoIamCrypto } = await import('./iam-expo-crypto')
    this.crypto = expoIamCrypto
    return expoIamCrypto
  }

  /** Build and remember one attempt, returning the browser authorization URL. */
  async prepare(context: LoginChannelContext, redirectUri: string = IAM_REDIRECT_URI): Promise<string> {
    let config
    try {
      config = await context.publicApi.authConfig()
    } catch {
      throw new IamLoginError('IAM_NOT_CONFIGURED', 'The relay did not advertise IAM sign-in.')
    }
    if (config.oidc === null) {
      throw new IamLoginError('IAM_NOT_CONFIGURED', 'IAM sign-in is not configured on this relay.')
    }
    const { attempt, challenge } = await createIamAttempt(config.oidc, await this.cryptoFor(), redirectUri)
    this.pending = { attempt, baseUrl: context.baseUrl }
    return buildAuthorizeUrl(attempt, challenge)
  }

  /** Resume with the callback URL delivered by the system browser. */
  async complete(context: LoginChannelContext, callbackUrl: string): Promise<LoginOutcome> {
    const params = parseIamCallback(callbackUrl)
    const pending = this.pending
    // A cold process loses the in-memory verifier; the code cannot be exchanged
    // and the user must start over. Say so instead of sending a stale code.
    if (pending === undefined || pending.baseUrl !== context.baseUrl) {
      throw new IamLoginError('IAM_LOGIN_INTERRUPTED', 'The sign-in attempt was lost. Start again.')
    }
    this.pending = undefined
    if (params === null) {
      throw new IamLoginError('IAM_LOGIN_INVALID', 'The callback is not an IAM sign-in result.')
    }
    if (params.error !== undefined) {
      throw new IamLoginError('IAM_LOGIN_DENIED', params.errorDescription ?? params.error)
    }
    if (params.state !== pending.attempt.state) {
      throw new IamLoginError('IAM_LOGIN_INVALID', 'The IAM state does not match this attempt.')
    }
    if (params.code === undefined || params.code.length === 0) {
      throw new IamLoginError('IAM_LOGIN_INVALID', 'The IAM callback carried no code.')
    }
    const session = await context.publicApi.exchangeIamOidc({
      code: params.code,
      codeVerifier: pending.attempt.verifier,
      redirectUri: pending.attempt.redirectUri,
      nonce: pending.attempt.nonce,
    })
    const { credentials } = await serverSession.registerWithAccountToken(
      context.baseUrl,
      context.identity,
      session.token,
      session.account,
    )
    return {
      account: credentials.account ?? session.account,
      loginMethod: 'iam',
    }
  }
}
