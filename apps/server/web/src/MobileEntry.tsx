import { useEffect, useState } from 'react'
import { authConfig } from './api'
import { clearLoginPending } from './aiserver'
import { buildAuthorizeUrl } from './oidc'

/** DSH Go 工作台入口。每次按当前 IAM 身份授权，避免沿用上一个用户的中继会话。 */
export function MobileEntry() {
  const [error, setError] = useState('')
  useEffect(() => {
    let active = true
    async function open() {
      const { oidc } = await authConfig()
      if (!active) return
      if (!oidc) throw new Error('当前中继尚未启用企业统一登录。')
      clearLoginPending()
      const target = await buildAuthorizeUrl(oidc, { silent: true })
      if (active) window.location.replace(target)
    }
    void open().catch(err => {
      if (active) setError(err instanceof Error ? err.message : '暂时无法连接企业身份服务。')
    })
    return () => { active = false }
  }, [])
  return <main className="auth-page"><section className="auth-content auth-callback">
    {error ? <><p role="alert">{error}</p><a href="/app/login">返回登录</a></>
      : <p role="status">正在确认企业账号…</p>}
  </section></main>
}
