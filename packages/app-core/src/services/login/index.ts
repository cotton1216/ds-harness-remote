export { loginFlow, LoginFlow } from './login-flow'
export { githubOAuthLoginChannel, googleOAuthLoginChannel, qqOAuthLoginChannel, oauthLoginChannel } from './oauth-channel'
export { passwordLoginChannel, type PasswordLoginInput } from './password-channel'
export { IamLoginChannel, IamLoginError } from './iam-channel'
export {
  IAM_REDIRECT_URI,
  IAM_REDIRECT_URI_IOS,
  base64UrlEncode,
  buildAuthorizeUrl,
  createIamAttempt,
  iamRedirectUriFor,
  isIamCallbackUrl,
  parseIamCallback,
} from './iam-flow'
export type { IamAttempt, IamAuthorizeConfig, IamCallbackParams, IamCrypto } from './iam-flow'
export type {
  ImmediateLoginChannel,
  LoginChannelContext,
  LoginOutcome,
  RedirectLoginChannel,
} from './types'

import type { RedirectLoginMethod } from '../../types'
import { githubOAuthLoginChannel, googleOAuthLoginChannel, qqOAuthLoginChannel, oauthLoginChannel } from './oauth-channel'
import type { RedirectLoginChannel } from './types'

export const redirectLoginChannels: Record<RedirectLoginMethod, RedirectLoginChannel> = {
  oauth: oauthLoginChannel,
  'github-oauth': githubOAuthLoginChannel,
  'google-oauth': googleOAuthLoginChannel,
  'qq-oauth': qqOAuthLoginChannel,
}

export function redirectLoginChannelFor(method: RedirectLoginMethod | undefined): RedirectLoginChannel {
  return redirectLoginChannels[method ?? 'oauth']
}
