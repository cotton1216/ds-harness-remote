/**
 * `/app/callback`：账号授权完成后浏览器回跳的落地点。
 *
 * 两条登录流程共用这一个地址，靠 `sessionStorage` 里的待校验参数区分：
 * 有「如意账号」的 pending 就走 AI-Server 换票，否则走 IAM OIDC。两者互斥写入，
 * 发起登录时会清掉另一套，所以这里不会取错谜题。
 *
 * 除校验 `state`、换票、进设备页之外，还要处理授权页拒绝（`error=access_denied`），
 * 给用户一个能回到登录页的出口，而不是停在空白页。
 *
 * `access_denied` 有两种完全不同的成因，必须分开说：
 * 用户自己点了「拒绝」→ 说取消；IAM 判定账号没有该应用权限（`error_description`
 * 含 `not authorized`）→ 不是取消，要引导「切换账号」。一律说「你取消了账号登录」
 * 会让有权限的人以为是手滑，实际是账号选错了。
 */
import { Alert, Button, Result, Spin, Typography } from 'antd'
import { useEffect, useRef, useState } from 'react'
import { authConfig, exchangeAiserverCode, exchangeOidcCode, exchangePortalCode, type Account } from './api'
import { clearLoginPending, takeAiserverPending } from './aiserver'
import { buildAuthorizeUrl, takePending } from './oidc'
import { navigate } from './main'

const { Text } = Typography

/**
 * 回调参数可能在 query，也可能在 fragment。
 *
 * 自定义 scheme（`ruyiai://auth2/callback`）只能走 `#code=…`，AI-Server 的授权页
 * 对深链就是这么回传的；浏览器回跳是否也这样取决于授权页实现。两种都读，
 * 免得出现「明明跳回来了却提示缺授权码」。
 */
function readCallbackParams(): URLSearchParams {
  const search = new URLSearchParams(window.location.search)
  if (search.get('code') !== null || search.get('error') !== null) return search
  return new URLSearchParams(window.location.hash.replace(/^#/, ''))
}

export function OidcCallback({ onAuthSuccess }: { onAuthSuccess: (account: Account) => void }) {
  /** `null` 表示还没出错；`kind` 决定要不要给「切换账号」这条出路。 */
  const [error, setError] = useState<{ kind: 'cancelled' | 'noAccess' | 'failed'; text: string } | null>(null)
  const [switching, setSwitching] = useState(false)
  const started = useRef(false)

  useEffect(() => {
    // React 严格模式下 effect 会跑两次；换票的 code 是一次性的，必须只跑一次。
    if (started.current) return
    started.current = true
    const params = readCallbackParams()
    const denied = params.get('error')
    if (denied !== null) {
      const description = params.get('error_description') ?? ''
      if (denied === 'login_required' || denied === 'interaction_required') {
        setError({ kind: 'failed', text: '当前网页的企业登录状态已过期，请返回登录完成身份认证。' })
      } else if (denied === 'access_denied' && /not authorized/i.test(description)) {
        // 账号本身没被授予「如意 AI 客户端」：换账号才有意义，重试同一个账号只会再被挡。
        setError({ kind: 'noAccess', text: '当前账号没有访问如意 AI 的权限。请切换有权限的企业账号后重试。' })
      } else if (denied === 'access_denied') {
        setError({ kind: 'cancelled', text: '你取消了账号登录。' })
      } else {
        setError({ kind: 'failed', text: description !== '' ? `账号登录未能完成：${description}` : '账号登录未能完成，请重试。' })
      }
      return
    }
    const code = params.get('code')
    if (!code) { setError({ kind: 'failed', text: '回调缺少授权码，请重新登录。' }); return }

    // 先看是不是如意账号登录发起的：这套的 pending 独立存放，存在就优先用。
    const aserver = takeAiserverPending()
    if (aserver !== undefined) {
      // state 不匹配说明这个回调不是本次登录发起的，直接拒绝而不是尝试换票。
      if (params.get('state') !== aserver.state) { setError({ kind: 'failed', text: '登录状态校验失败，请重新登录。' }); return }
      void (async () => {
        try {
          const account = await exchangeAiserverCode({
            code,
            codeVerifier: aserver.verifier,
            // 复用授权请求里那个值：AI-Server 按逐字比对，重新拼一次就可能差一个斜杠。
            redirectUri: aserver.redirectUri,
          })
          onAuthSuccess(account)
        } catch (err) {
          setError({ kind: 'failed', text: err instanceof Error ? err.message : '如意账号登录失败，请重试。' })
        }
      })()
      return
    }

    const pending = takePending()
    // 门户票据优先：`sso_code` 一定不是本应用的授权码，本地残留的 pending 与它无关。
    if (code.startsWith('sso_code_')) {
      // 首选服务端直接换票（PaaS 自定义 SSO），浏览器不跳转、不暴露 accessToken；
      // 服务端没配 DSH_IAM_PORTAL_* 时退回 OIDC 跳转，复用浏览器里的 SSO 会话。
      void (async () => {
        try { onAuthSuccess(await exchangePortalCode({ code })); return } catch { /* 退回 OIDC */ }
        await resumeWithSsoSession()
      })()
      return
    }
    if (pending === undefined) {
      setError({ kind: 'failed', text: '登录会话已过期，请重新发起登录。' })
      return
    }
    // state 不匹配说明这个回调不是本次登录发起的，直接拒绝而不是尝试换票。
    if (params.get('state') !== pending.state) { setError({ kind: 'failed', text: '登录状态校验失败，请重新登录。' }); return }
    void (async () => {
      try {
        const account = await exchangeOidcCode({
          code,
          codeVerifier: pending.verifier,
          // 复用授权请求里那个值：IAM 与中继都按逐字比对，重新拼一次就可能差一个斜杠。
          redirectUri: pending.redirectUri,
          nonce: pending.nonce,
        })
        onAuthSuccess(account)
      } catch (err) {
        setError({ kind: 'failed', text: err instanceof Error ? err.message : '统一身份登录失败，请重试。' })
      }
    })()
  }, [onAuthSuccess])

  /**
   * 从 PaaS 门户进来时补跑一次本应用授权。
   *
   * 不带 `prompt=login`：要的正是复用浏览器里已有的 IAM SSO 会话，让用户无感。
   * 会话失效或没有中继权限时，IAM 会按既有分支回 `error=…`，不会卡在这里。
   */
  async function resumeWithSsoSession() {
    setSwitching(true)
    try {
      const config = await authConfig()
      if (config.oidc !== null) {
        clearLoginPending()
        window.location.assign(await buildAuthorizeUrl(config.oidc))
        return
      }
    } catch { /* 拿不到配置就退回登录页，由用户手动点登录 */ }
    setSwitching(false)
    navigate('/app/login')
  }

  /**
   * 换一个企业账号重新走授权。
   *
   * IAM 默认复用浏览器里的 SSO 会话，直接重发授权只会拿回同一个被拒的账号，
   * 所以这里必须带 `prompt=login`，让 IAM 跳到自己的账密登录页重新选人。
   */
  async function switchAccount() {
    setSwitching(true)
    try {
      const config = await authConfig()
      if (config.oidc !== null) {
        clearLoginPending()
        window.location.assign(await buildAuthorizeUrl(config.oidc, { promptLogin: true }))
        return
      }
    } catch { /* 拿不到配置就退回登录页，由用户手动点登录 */ }
    setSwitching(false)
    navigate('/app/login')
  }

  if (error === null) {
    return <main className="auth-page"><section className="auth-content auth-callback">
      <Spin size="large" />
      <Text className="auth-callback-hint">正在完成登录…</Text>
    </section></main>
  }
  return <main className="auth-page"><section className="auth-content auth-callback">
    <Result
      status="warning"
      title={error.kind === 'noAccess' ? '当前账号没有访问权限' : '无法完成登录'}
      subTitle={<Alert type="error" showIcon message={error.text} />}
      extra={<>
        {error.kind === 'noAccess' && <Button type="primary" loading={switching} onClick={() => void switchAccount()}>切换账号登录</Button>}
        <Button type={error.kind === 'noAccess' ? 'default' : 'primary'} onClick={() => navigate('/app/login')}>返回登录</Button>
      </>}
    />
  </section></main>
}
