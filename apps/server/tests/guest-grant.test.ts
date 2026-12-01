import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { createRemoteServer } from '../src/server.js'

/**
 * 访客授权码把「连接哪台主机、能在哪个域里操作」从账号成员身份里拆出来：
 * 兑换后设备仍记在 host 的账号目录下，但只允许连这台 host，而且不能调用任何账号管理端点。
 */
describe('访客授权码', () => {
  let dir = ''
  let app: ReturnType<typeof createRemoteServer> | undefined
  let base = ''

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'dsh-guest-'))
    app = createRemoteServer({
      accounts: [
        { account: 'owner@example.test', password: '{{SECRET_ownerpwd}}' },
        { account: 'other@example.test', password: '{{SECRET_otherpwd}}' },
      ],
      dataFile: join(dir, 'state.json'),
      publicUrl: 'http://localhost:8080',
    })
    app.server.listen(0, '127.0.0.1')
    await once(app.server, 'listening')
    base = `http://127.0.0.1:${(app.server.address() as { port: number }).port}`
  })

  afterEach(async () => {
    await app?.close()
    app = undefined
    rmSync(dir, { recursive: true, force: true })
  })

  async function call(path: string, method = 'GET', body?: unknown, token?: string) {
    const response = await fetch(`${base}/api/v1${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', ...(token === undefined ? {} : { Authorization: `Bearer ${token}` }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(5000),
    })
    return { status: response.status, data: await response.json() as any }
  }

  async function signIn(email: string) {
    const result = await call('/auth/login', 'POST', { email, password: email.startsWith('owner') ? '{{SECRET_ownerpwd}}' : '{{SECRET_otherpwd}}' })
    expect(result.status, JSON.stringify(result.data)).toBe(200)
    return result.data.token as string
  }

  async function register(session: string, role: 'host' | 'client', name: string) {
    const descriptor = { deviceId: randomUUID(), identityKey: 'A'.repeat(43), name, role, platform: 'linux', clientVersion: '0.6.9' }
    const result = await call('/devices/register', 'POST', { v: 1, device: descriptor }, session)
    expect(result.status, JSON.stringify(result.data)).toBe(200)
    return { descriptor, accessToken: result.data.accessToken as string }
  }

  async function guestDevice(name: string) {
    return { deviceId: randomUUID(), identityKey: 'B'.repeat(42) + 'A', name, role: 'client' as const, platform: 'ios', clientVersion: '0.6.9' }
  }

  it('只有 host 能签发访客码，且码只兑换成受限 guest 设备', async () => {
    const owner = await signIn('owner@example.test')
    const host = await register(owner, 'host', 'owner-mac')
    const phone = await register(owner, 'client', 'owner-phone')

    const denied = await call('/account/guest-codes', 'POST', {}, phone.accessToken)
    expect(denied.status).toBe(403)

    const issued = await call('/account/guest-codes', 'POST', { scope: ['codex'], maxUses: 1, ttlMs: 60_000 }, host.accessToken)
    expect(issued.status, JSON.stringify(issued.data)).toBe(200)
    expect(issued.data.scope).toEqual(['codex'])

    const device = await guestDevice('friend-phone')
    const redeemed = await call('/devices/register-with-guest-code', 'POST', { v: 1, code: issued.data.code, device })
    expect(redeemed.status, JSON.stringify(redeemed.data)).toBe(200)
    expect(redeemed.data.guest).toMatchObject({ hostDeviceId: host.descriptor.deviceId, scope: ['codex'] })

    // 一次性码不可复用。
    const again = await call('/devices/register-with-guest-code', 'POST', { v: 1, code: issued.data.code, device: await guestDevice('friend-2') })
    expect(again.status).toBe(401)

    const guests = await call('/account/guests', 'GET', undefined, host.accessToken)
    expect(guests.status).toBe(200)
    expect(guests.data.items.map((item: any) => item.deviceId)).toEqual([device.deviceId])
    expect(guests.data.items[0].guest).toMatchObject({ hostDeviceId: host.descriptor.deviceId, scope: ['codex'] })
  })

  it('访客令牌不能碰任何账号管理端点', async () => {
    const owner = await signIn('owner@example.test')
    const host = await register(owner, 'host', 'owner-mac')
    const issued = await call('/account/guest-codes', 'POST', {}, host.accessToken)
    const redeemed = await call('/devices/register-with-guest-code', 'POST', { v: 1, code: issued.data.code, device: await guestDevice('friend') })
    const guestToken = redeemed.data.accessToken as string

    // 只看见被授权的那台主机，看不到账号里的其它设备。
    const visible = await call('/devices', 'GET', undefined, guestToken)
    expect(visible.status).toBe(200)
    expect(visible.data.items.map((item: any) => item.deviceId)).toEqual([host.descriptor.deviceId])
    // 不能发码把别人拉进账号。
    expect((await call('/account/registration-codes', 'POST', {}, guestToken)).status).toBe(403)
    // 不能删掉主人的主机。
    expect((await call(`/account/devices/${host.descriptor.deviceId}`, 'DELETE', undefined, guestToken)).status).toBe(403)
    // 不能以账号会话身份登记新设备。
    expect((await call('/devices/register-owned-role', 'POST', { v: 1, device: await guestDevice('sneaky') }, guestToken)).status).toBe(403)
    // 自己的身份仍然可查，访客信息随之返回。
    const me = await call('/me', 'GET', undefined, guestToken)
    expect(me.status).toBe(200)
    expect(me.data.guest.hostDeviceId).toBe(host.descriptor.deviceId)
  })

  it('撤销访客后令牌立即失效，且同一物理设备不能被普通注册转正', async () => {
    const owner = await signIn('owner@example.test')
    const host = await register(owner, 'host', 'owner-mac')
    const issued = await call('/account/guest-codes', 'POST', {}, host.accessToken)
    const device = await guestDevice('friend')
    const redeemed = await call('/devices/register-with-guest-code', 'POST', { v: 1, code: issued.data.code, device })

    const promoted = await call('/devices/register', 'POST', { v: 1, device }, owner)
    expect(promoted.status).toBe(404)

    const revoked = await call(`/account/guests/${device.deviceId}`, 'DELETE', undefined, host.accessToken)
    expect(revoked.status, JSON.stringify(revoked.data)).toBe(200)
    expect((await call('/me', 'GET', undefined, redeemed.data.accessToken)).status).toBe(401)
  })

  it('同一个配对端点也能兑换访客码，返回体带 guest 授权', async () => {
    const owner = await signIn('owner@example.test')
    const host = await register(owner, 'host', 'owner-mac')
    const issued = await call('/account/guest-codes', 'POST', {}, host.accessToken)
    const redeemed = await call('/devices/register-with-code', 'POST', { v: 1, code: issued.data.code, device: await guestDevice('friend') })
    expect(redeemed.status, JSON.stringify(redeemed.data)).toBe(200)
    expect(redeemed.data.guest).toMatchObject({ hostDeviceId: host.descriptor.deviceId, scope: ['codex'] })
  })

  it('只接受 codex 域，越界 scope 直接拒绝', async () => {
    const owner = await signIn('owner@example.test')
    const host = await register(owner, 'host', 'owner-mac')
    expect((await call('/account/guest-codes', 'POST', { scope: ['bot'] }, host.accessToken)).status).toBe(400)
  })

  it('访客只能连签发它的主机', async () => {
    const owner = await signIn('owner@example.test')
    const host = await register(owner, 'host', 'owner-mac')
    const otherHost = await register(owner, 'host', 'owner-pc')
    const issued = await call('/account/guest-codes', 'POST', {}, host.accessToken)
    const device = await guestDevice('friend')
    await call('/devices/register-with-guest-code', 'POST', { v: 1, code: issued.data.code, device })

    const store = app!.store
    expect(store.guestMayLink(device.deviceId, host.descriptor.deviceId)).toBe(true)
    expect(store.guestMayLink(device.deviceId, otherHost.descriptor.deviceId)).toBe(false)
    expect(store.guestOf(device.deviceId)).toBe(host.descriptor.deviceId)
  })
})
