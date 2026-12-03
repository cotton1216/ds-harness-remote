import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { createRemoteServer } from '../src/server.js'

describe('客户端心跳与主机配对视图', () => {
  let dir = ''
  let app: ReturnType<typeof createRemoteServer> | undefined
  let base = ''

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'dsh-presence-'))
    app = createRemoteServer({
      accounts: [{ account: 'owner@example.test', password: '{{SECRET_ownerpwd}}' }],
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

  async function register(role: 'host' | 'client', name: string) {
    const login = await call('/auth/login', 'POST', { email: 'owner@example.test', password: '{{SECRET_ownerpwd}}' })
    expect(login.status, JSON.stringify(login.data)).toBe(200)
    const descriptor = { deviceId: randomUUID(), identityKey: 'A'.repeat(43), name, role, platform: 'linux', clientVersion: '0.6.9' }
    const result = await call('/devices/register', 'POST', { v: 1, device: descriptor }, login.data.token)
    expect(result.status, JSON.stringify(result.data)).toBe(200)
    return { session: login.data.token as string, descriptor, accessToken: result.data.accessToken as string }
  }

  it('心跳把客户端置为在线，配对接口按主机聚合手机', async () => {
    const host = await register('host', 'owner-mac')
    const phone = await register('client', 'owner-phone')

    const before = await call('/account/devices', 'GET', undefined, host.session)
    expect(before.data.items.find((d: any) => d.deviceId === phone.descriptor.deviceId).online).toBe(false)

    expect((await call('/devices/self/presence', 'POST', undefined, phone.accessToken)).status).toBe(200)
    const after = await call('/account/devices', 'GET', undefined, host.session)
    expect(after.data.items.find((d: any) => d.deviceId === phone.descriptor.deviceId).online).toBe(true)

    // 建链成功才写配对；这里直接调用存储层模拟一次成功的 Host↔Client 连接。
    app!.store.recordPairing(host.descriptor.deviceId, phone.descriptor.deviceId, 'account')
    const pairings = await call('/account/pairings', 'GET', undefined, host.session)
    expect(pairings.status, JSON.stringify(pairings.data)).toBe(200)
    expect(pairings.data.hosts).toHaveLength(1)
    expect(pairings.data.hosts[0].clients).toHaveLength(1)
    expect(pairings.data.hosts[0].clients[0].device.deviceId).toBe(phone.descriptor.deviceId)
    expect(pairings.data.hosts[0].clients[0].authorization).toBe('account')
    expect(pairings.data.unpairedClients).toHaveLength(0)

    // 手机自己解绑这台主机：只删自己的关系，之后在未配对列表里可见。
    const unpair = await call(`/account/pairings/${host.descriptor.deviceId}`, 'DELETE', undefined, phone.accessToken)
    expect(unpair.status, JSON.stringify(unpair.data)).toBe(200)
    const afterUnpair = await call('/account/pairings', 'GET', undefined, host.session)
    expect(afterUnpair.data.hosts).toHaveLength(0)
    expect(afterUnpair.data.unpairedClients.map((d: any) => d.deviceId)).toContain(phone.descriptor.deviceId)

    // 管理台用账号会话解除指定主机与手机的关系：不需要手机令牌，
    // 解除后同样只掉关系、不吊销设备身份。
    app!.store.recordPairing(host.descriptor.deviceId, phone.descriptor.deviceId, 'account')
    const adminUnpair = await call(`/account/pairings/${host.descriptor.deviceId}/${phone.descriptor.deviceId}`, 'DELETE', undefined, host.session)
    expect(adminUnpair.status, JSON.stringify(adminUnpair.data)).toBe(200)
    const afterAdminUnpair = await call('/account/pairings', 'GET', undefined, host.session)
    expect(afterAdminUnpair.data.hosts).toHaveLength(0)
    expect(afterAdminUnpair.data.unpairedClients.map((d: any) => d.deviceId)).toContain(phone.descriptor.deviceId)
    const devicesAfterAdminUnpair = await call('/account/devices', 'GET', undefined, host.session)
    expect(devicesAfterAdminUnpair.data.items.map((d: any) => d.deviceId)).toContain(phone.descriptor.deviceId)

    // 封禁是持久关系级拒绝：删掉配对并把手机归到这台 Host 的封禁名单，
    // 手机不会回到未配对列表；即使底层再写入配对记录也保持封禁。
    const block = await call(`/account/pairings/${host.descriptor.deviceId}/${phone.descriptor.deviceId}/block`, 'POST', undefined, host.session)
    expect(block.status, JSON.stringify(block.data)).toBe(200)
    app!.store.recordPairing(host.descriptor.deviceId, phone.descriptor.deviceId, 'account')
    const blockedView = await call('/account/pairings', 'GET', undefined, host.session)
    expect(blockedView.data.hosts).toHaveLength(1)
    expect(blockedView.data.hosts[0].clients).toHaveLength(0)
    expect(blockedView.data.hosts[0].blockedClients).toHaveLength(1)
    expect(blockedView.data.hosts[0].blockedClients[0].device.deviceId).toBe(phone.descriptor.deviceId)
    expect(blockedView.data.unpairedClients.map((d: any) => d.deviceId)).not.toContain(phone.descriptor.deviceId)
    expect(app!.store.isPairingBlocked(host.descriptor.deviceId, phone.descriptor.deviceId)).toBe(true)

    // 解封只解除拒绝，不恢复旧配对；手机回到未配对列表，需要自己再连一次。
    const unblock = await call(`/account/pairings/${host.descriptor.deviceId}/${phone.descriptor.deviceId}/block`, 'DELETE', undefined, host.session)
    expect(unblock.status, JSON.stringify(unblock.data)).toBe(200)
    const unblockedView = await call('/account/pairings', 'GET', undefined, host.session)
    expect(unblockedView.data.hosts).toHaveLength(0)
    expect(unblockedView.data.unpairedClients.map((d: any) => d.deviceId)).toContain(phone.descriptor.deviceId)
    expect(app!.store.isPairingBlocked(host.descriptor.deviceId, phone.descriptor.deviceId)).toBe(false)
  })
})
