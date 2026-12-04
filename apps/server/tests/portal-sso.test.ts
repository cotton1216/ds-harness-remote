import { describe, expect, it } from 'vitest'
import { OidcError, portalIdentityFromCode, type PortalSsoConfig } from '../src/iam-oidc.js'

/**
 * PaaS 自定义 SSO 的面很小：一次换票 + 一次读资料。用假 fetch 把两段响应的
 * 解析钉死，避免真实 IAM 的字段名变化悄悄退化成「登录后变成另一个人」。
 */

const config: PortalSsoConfig = {
  issuer: 'https://iam.example.com/iam',
  appCode: 'dsh-relay',
  tenantCode: 'xxt',
  timeoutMs: 1_000,
}

function fakeFetch(routes: Record<string, unknown>): typeof fetch {
  return (async (input: string | URL | Request) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
    const body = routes[url]
    if (body === undefined) return new Response('{}', { status: 404 })
    return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } })
  }) as typeof fetch
}

describe('portalIdentityFromCode', () => {
  it('换票后用 /api/auth/me 的 id 作 subject，账号与 OIDC 同源', async () => {
    const fetchImpl = fakeFetch({
      'https://iam.example.com/iam/api/sso/token': { code: 200, data: { accessToken: 'at_1' } },
      'https://iam.example.com/iam/api/auth/me': { code: 200, data: { id: 'usr_01', username: 'xubinbin', email: 'a@b.com' } },
    })
    await expect(portalIdentityFromCode(config, 'sso_code_x', fetchImpl)).resolves.toEqual({
      issuer: config.issuer,
      subject: 'usr_01',
      username: 'xubinbin',
      email: 'a@b.com',
    })
  })

  it('缺 accessToken 按无效票据拒绝', async () => {
    const fetchImpl = fakeFetch({
      'https://iam.example.com/iam/api/sso/token': { code: 200, data: {} },
    })
    await expect(portalIdentityFromCode(config, 'sso_code_x', fetchImpl)).rejects.toMatchObject({ code: 'AUTH_INVALID' } satisfies Partial<OidcError>)
  })

  it('资料里没有用户 id 时不猜身份', async () => {
    const fetchImpl = fakeFetch({
      'https://iam.example.com/iam/api/sso/token': { code: 200, data: { accessToken: 'at_1' } },
      'https://iam.example.com/iam/api/auth/me': { code: 200, data: { username: 'xubinbin' } },
    })
    await expect(portalIdentityFromCode(config, 'sso_code_x', fetchImpl)).rejects.toMatchObject({ code: 'AUTH_INVALID' })
  })
})
