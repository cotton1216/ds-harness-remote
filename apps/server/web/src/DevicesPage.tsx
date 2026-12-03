// Simplified upstream HostsPage + product AppHeader. No remote/open/admin actions.
import { Alert, Button, Card, Collapse, Empty, Input, Layout, Popconfirm, Space, Table, Tag, Typography } from 'antd'
import { CloudServerOutlined, DeleteOutlined, DesktopOutlined, DisconnectOutlined, EditOutlined, LinkOutlined, MobileOutlined, StopOutlined, WifiOutlined } from '@ant-design/icons'
import type { TableColumnsType } from 'antd'
import { useCallback, useEffect, useState } from 'react'
import { api, RequestError, type Device, type DeviceList, type PairingList } from './api'
import { ThemeToggle } from './ThemeToggle'
import { SiteFooter } from './SiteFooter'
const { Paragraph, Text, Title } = Typography

type DeviceGroup = { key: string; name: string; platform: string; online: boolean; host: Device; client: Device; children: Device[] }
type DeviceRow = Device | DeviceGroup
const isGroup = (d: DeviceRow): d is DeviceGroup => 'key' in d
const platformName = (platform: string) => ({ darwin: 'macOS', win32: 'Windows', linux: 'Linux', android: 'Android', ios: 'iOS' })[platform] ?? platform
const timeText = (value?: number) => value ? new Date(value).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—'
// 同一台桌面机在同一进程里注册了 Host 和 Client 两条身份。后台按名称合并成
// 一行「桌面双身份」，展开后仍能分别改名/删除，避免看起来像两台设备。
function groupDevices(items: Device[]): DeviceRow[] {
  const hosts = new Map<string, Device>(), clients = new Map<string, Device>()
  for (const d of items) (d.role === 'host' ? hosts : clients).set(d.name.trim().toLowerCase(), d)
  const grouped = new Set<string>(), rows: DeviceRow[] = []
  for (const [key, host] of hosts) {
    // 桌面端两条身份通常同名；部分版本会给客户端加后缀（如 "XBB-4.local 客户端"），
    // 也按同一台机器合并。只接受一个匹配，避免把同名手机误并进来。
    const client = clients.get(key) ?? [...clients.values()].find(c => c.name.trim().toLowerCase().startsWith(`${key} `))
    if (!client) continue
    grouped.add(key)
    rows.push({ key, name: host.name, platform: host.platform, online: host.online || client.online, host, client, children: [host, client] })
  }
  for (const d of items) {
    const key = d.name.trim().toLowerCase()
    if ((d.role === 'host' || d.role === 'client') && grouped.has(key) && (hosts.get(key) === d || clients.get(key) === d)) continue
    rows.push(d)
  }
  return rows.sort((a, b) => Number(isGroup(b) ? b.online : b.online) - Number(isGroup(a) ? a.online : a.online))
}

function StatusDot({ online }: { online: boolean }) {
  return <span className={`host-status-dot ${online ? 'is-online' : ''}`} aria-hidden="true" />
}

export function DevicesPage({ account, onSignedOut }: { account: string; onSignedOut: () => void }) {
  const [result, setResult] = useState<DeviceList>()
  const [pairings, setPairings] = useState<PairingList>()
  const [loading, setLoading] = useState(true)
  const [loggingOut, setLoggingOut] = useState(false)
  const [error, setError] = useState('')
  const [updated, setUpdated] = useState('')
  const [renaming, setRenaming] = useState<Device>()
  const [newName, setNewName] = useState('')
  const [savingName, setSavingName] = useState(false)
  const [removing, setRemoving] = useState('')
  const [unlinking, setUnlinking] = useState('')
  const [blocking, setBlocking] = useState('')
  const [unblocking, setUnblocking] = useState('')
  const [cleaning, setCleaning] = useState(false)
  const load = useCallback(async () => {
    setLoading(true); setError('')
    try {
      const [data, pairingData] = await Promise.all([api<DeviceList>('/account/devices'), api<PairingList>('/account/pairings')])
      setResult(data); setPairings(pairingData); setUpdated(new Date().toLocaleTimeString('zh-CN'))
    }
    catch (err) { if (err instanceof RequestError && err.status === 401) onSignedOut(); else setError(err instanceof Error ? err.message : '加载失败，请重试。') }
    finally { setLoading(false) }
  }, [onSignedOut])
  async function submitRename() {
    if (!renaming) return
    const name = newName.trim()
    if (!name) { setError('设备名称不能为空'); return }
    setSavingName(true); setError('')
    try { await api(`/devices/${encodeURIComponent(renaming.deviceId)}/name`, { name }); setRenaming(undefined); await load() }
    catch (err) { setError(err instanceof Error ? err.message : '改名失败，请重试。') }
    finally { setSavingName(false) }
  }
  async function removeDevice(d: Device) {
    setRemoving(d.deviceId); setError('')
    try {
      await api(`/account/devices/${encodeURIComponent(d.deviceId)}`, undefined, 'DELETE')
      if (renaming?.deviceId === d.deviceId) setRenaming(undefined)
      await load()
    } catch (err) {
      if (err instanceof RequestError && err.status === 401) onSignedOut()
      else setError(err instanceof Error ? err.message : '删除失败，请重试。')
    } finally { setRemoving('') }
  }
  async function removePairing(hostId: string, clientId: string) {
    const key = `${hostId}/${clientId}`
    setUnlinking(key); setError('')
    try {
      await api(`/account/pairings/${encodeURIComponent(hostId)}/${encodeURIComponent(clientId)}`, undefined, 'DELETE')
      await load()
    } catch (err) {
      if (err instanceof RequestError && err.status === 401) onSignedOut()
      else setError(err instanceof Error ? err.message : '解除配对失败，请重试。')
    } finally { setUnlinking('') }
  }
  async function blockPairing(hostId: string, clientId: string) {
    const key = `${hostId}/${clientId}`
    setBlocking(key); setError('')
    try {
      await api(`/account/pairings/${encodeURIComponent(hostId)}/${encodeURIComponent(clientId)}/block`, {})
      await load()
    } catch (err) {
      if (err instanceof RequestError && err.status === 401) onSignedOut()
      else setError(err instanceof Error ? err.message : '封禁失败，请重试。')
    } finally { setBlocking('') }
  }
  async function unblockPairing(hostId: string, clientId: string) {
    const key = `${hostId}/${clientId}`
    setUnblocking(key); setError('')
    try {
      await api(`/account/pairings/${encodeURIComponent(hostId)}/${encodeURIComponent(clientId)}/block`, undefined, 'DELETE')
      await load()
    } catch (err) {
      if (err instanceof RequestError && err.status === 401) onSignedOut()
      else setError(err instanceof Error ? err.message : '解封失败，请重试。')
    } finally { setUnblocking('') }
  }
  async function cleanOffline() {
    const targets = (result?.items ?? []).filter(d => !d.online)
    if (!targets.length) return
    setCleaning(true); setError('')
    try {
      for (const target of targets) {
        await api(`/account/devices/${encodeURIComponent(target.deviceId)}`, undefined, 'DELETE')
      }
      await load()
    } catch (err) {
      if (err instanceof RequestError && err.status === 401) onSignedOut()
      else setError(err instanceof Error ? err.message : '清理离线设备失败，请重试。')
      await load()
    } finally { setCleaning(false) }
  }
  useEffect(() => { void load() }, [load])
  async function logout() {
    setLoggingOut(true)
    try { await api('/auth/logout', {}); onSignedOut() }
    catch (err) { setError(err instanceof Error ? err.message : '退出失败，请重试。') }
    finally { setLoggingOut(false) }
  }
  const devices = groupDevices(result?.items ?? [])
  const allHosts = (result?.items ?? []).filter(d => d.role === 'host')
  const pairedHostIds = new Set(pairings?.hosts.map(p => p.host.deviceId) ?? [])
  const unpairedHosts = allHosts.filter(h => !pairedHostIds.has(h.deviceId))
  const unpairedPhones = pairings?.unpairedClients ?? []
  const pairCount = pairings?.hosts.reduce((n, h) => n + h.clients.length, 0) ?? 0
  const onlineHosts = allHosts.filter(h => h.online).length
  const unpairedCount = unpairedHosts.length + unpairedPhones.length
  const offlineDevices = (result?.items ?? []).filter(d => !d.online)

  const nameCell = (d: DeviceRow) => isGroup(d)
    ? <Space size={8}><StatusDot online={d.online} /><Text strong className="selfhost-device-name">{d.name}</Text><Tag color="blue">桌面双身份</Tag></Space>
    : renaming?.deviceId === d.deviceId
    ? <Space size={6} wrap>
        <Input size="small" value={newName} autoFocus maxLength={80} style={{ width: 180 }} onChange={event => setNewName(event.target.value)} onPressEnter={() => void submitRename()} onKeyDown={event => { if (event.key === 'Escape') setRenaming(undefined) }} />
        <Button size="small" type="primary" loading={savingName} onClick={() => void submitRename()}>保存</Button>
        <Button size="small" onClick={() => setRenaming(undefined)}>取消</Button>
      </Space>
    : <Space size={8}><StatusDot online={d.online} /><Text strong className="selfhost-device-name">{d.name}</Text><Button type="text" size="small" icon={<EditOutlined />} aria-label="修改设备名称" onClick={() => { setRenaming(d); setNewName(d.name) }} /></Space>

  const columns: TableColumnsType<DeviceRow> = [
    { title: '设备名称', dataIndex: 'name', key: 'name', render: (_: string, d) => nameCell(d) },
    { title: '状态', dataIndex: 'online', key: 'online', responsive: ['sm'], render: (online: boolean) => online ? <Tag color="green">在线</Tag> : <Tag>离线</Tag> },
    { title: '角色', key: 'role', responsive: ['md'], render: (_: unknown, d) => isGroup(d) ? <Space size={4}><Tag>Host</Tag><Tag>客户端</Tag></Space> : <Tag>{d.role === 'host' ? 'Host' : '客户端'}</Tag> },
    { title: '系统', dataIndex: 'platform', key: 'platform', responsive: ['md'], render: (platform: string) => platformName(platform) },
    { title: '客户端版本', key: 'clientVersion', responsive: ['lg'], render: (_: unknown, d) => isGroup(d) ? <Text type="secondary">{d.client.clientVersion} / {d.host.clientVersion}</Text> : d.clientVersion },
    { title: '工作端版本', key: 'harnessVersion', responsive: ['lg'], render: (_: unknown, d) => isGroup(d) ? (d.host.harnessVersion || '—') : (d.harnessVersion || '—') },
    {
      title: '操作', key: 'actions', render: (_: unknown, d) => isGroup(d) ? <Text type="secondary">展开后按身份处理</Text> : <Popconfirm title="删除设备" description={`删除后“${d.name}”需要重新登录才能再次连接，确定删除？`} okText="删除" cancelText="取消" okButtonProps={{ danger: true }} onConfirm={() => removeDevice(d)}>
        <Button type="text" size="small" danger icon={<DeleteOutlined />} loading={removing === d.deviceId} disabled={Boolean(removing) && removing !== d.deviceId} aria-label={`删除设备 ${d.name}`}>删除</Button>
      </Popconfirm>,
    },
  ]

  const pairingItems = (pairings?.hosts ?? []).map(({ host, clients, blockedClients }) => ({
    key: host.deviceId,
    label: <div className="pair-host-head">
      <div className="pair-host-identity">
        <StatusDot online={host.online} />
        <div className="pair-host-copy">
          <div className="pair-host-name-line"><Text strong ellipsis className="pair-host-name">{host.name}</Text><Tag bordered={false}>Host</Tag></div>
          <Text type="secondary" className="pair-host-meta">{platformName(host.platform)} · {clients.length} 台手机{blockedClients.length ? ` · ${blockedClients.length} 台封禁` : ''} · {host.online ? '在线' : '离线'}</Text>
        </div>
      </div>
      <div className="pair-host-side">
        <span className={`pair-host-state ${host.online ? 'is-online' : ''}`}>{host.online ? '在线' : '离线'}</span>
        <Text type="secondary" className="pair-host-time">最近活跃 {timeText(host.lastSeenAt)}</Text>
      </div>
    </div>,
    children: <div className="pair-phone-list">
      {clients.map(({ device, authorization, lastPairedAt, count }) => (
        <div className="pair-phone-row" key={device.deviceId}>
          <div className="pair-phone-main">
            <span className="pair-phone-icon"><MobileOutlined /></span>
            <div className="pair-phone-copy">
              <div className="pair-phone-name-line"><Text strong className="selfhost-device-name">{device.name}</Text><Tag color={device.online ? 'green' : undefined}>{device.online ? '在线' : '离线'}</Tag></div>
              <Text type="secondary">{platformName(device.platform)} · 客户端 {device.clientVersion}</Text>
            </div>
          </div>
          <div className="pair-phone-side">
            <Tag color={authorization === 'guest' ? 'gold' : 'blue'}>{authorization === 'guest' ? '访客码' : '同账号'}</Tag>
            <span className="pair-phone-time">最近配对 {timeText(lastPairedAt)} · 共 {count} 次</span>
            <div className="pair-phone-actions">
              <Popconfirm
                title="解除配对"
                description={`解除“${device.name}”与“${host.name}”的配对？当前连接会断开，手机端需要重新手动连接这台主机。`}
                okText="解除" cancelText="取消" okButtonProps={{ danger: true }}
                onConfirm={() => void removePairing(host.deviceId, device.deviceId)}
              >
                <Button type="text" size="small" danger loading={unlinking === `${host.deviceId}/${device.deviceId}`} aria-label={`解除 ${device.name} 与 ${host.name} 的配对`}>解除</Button>
              </Popconfirm>
              <Popconfirm
                title="封禁这台手机"
                description={`封禁后“${device.name}”将无法再连接“${host.name}”，当前连接会立即断开；解除封禁后仍需手机端手动重连。`}
                okText="封禁" cancelText="取消" okButtonProps={{ danger: true }}
                onConfirm={() => void blockPairing(host.deviceId, device.deviceId)}
              >
                <Button type="text" size="small" danger icon={<StopOutlined />} loading={blocking === `${host.deviceId}/${device.deviceId}`} aria-label={`封禁 ${device.name} 连接 ${host.name}`}>封禁</Button>
              </Popconfirm>
            </div>
          </div>
        </div>
      ))}
      {blockedClients.map(({ device, blockedAt }) => (
        <div className="pair-phone-row is-blocked" key={`blocked:${device.deviceId}`}>
          <div className="pair-phone-main">
            <span className="pair-phone-icon is-blocked"><StopOutlined /></span>
            <div className="pair-phone-copy">
              <div className="pair-phone-name-line"><Text strong className="selfhost-device-name">{device.name}</Text><Tag color="red">已封禁</Tag></div>
              <Text type="secondary">{platformName(device.platform)} · {device.online ? '在线' : '离线'} · 连接这台主机会被拒绝</Text>
            </div>
          </div>
          <div className="pair-phone-side">
            <span className="pair-phone-time">封禁于 {timeText(blockedAt)}</span>
            <div className="pair-phone-actions">
              <Popconfirm
                title="解除封禁"
                description={`解封后“${device.name}”可以重新连接“${host.name}”，但不会自动恢复配对关系，需要手机端手动连接。`}
                okText="解封" cancelText="取消"
                onConfirm={() => void unblockPairing(host.deviceId, device.deviceId)}
              >
                <Button type="text" size="small" loading={unblocking === `${host.deviceId}/${device.deviceId}`} aria-label={`解除封禁 ${device.name} 连接 ${host.name}`}>解封</Button>
              </Popconfirm>
            </div>
          </div>
        </div>
      ))}
      {!clients.length && !blockedClients.length && <div className="pair-empty"><Text type="secondary">这台主机当前没有手机配对</Text></div>}
    </div>,
  }))

  const identityTable = (group: DeviceGroup) => <Table<Device>
    rowKey="deviceId"
    size="small"
    pagination={false}
    dataSource={group.children}
    columns={[
      { title: '设备名称', dataIndex: 'name', key: 'name' },
      { title: '状态', dataIndex: 'online', key: 'online', render: (online: boolean) => online ? '在线' : '离线' },
      { title: '角色', key: 'role', render: (_: unknown, child: Device) => child.role === 'host' ? 'Host' : '客户端' },
      { title: '客户端版本', dataIndex: 'clientVersion', key: 'clientVersion', responsive: ['md'] },
      {
        title: '操作', key: 'actions', render: (_: unknown, child: Device) => (
          <Popconfirm title="删除身份" description={`删除“${child.name}”的${child.role === 'host' ? ' Host' : '客户端'}身份？`} okText="删除" cancelText="取消" okButtonProps={{ danger: true }} onConfirm={() => removeDevice(child)}>
            <Button type="text" size="small" danger loading={removing === child.deviceId}>删除</Button>
          </Popconfirm>
        ),
      },
    ]}
  />


  return <>
    <Layout.Header className="topbar product-topbar"><div className="topbar-inner"><div className="topbar-brand-group is-product"><a className="topbar-brand" href="/" aria-label="返回首页"><img className="topbar-brand-mark" src="/brand-ruyi.png" alt="" width="40" height="40" /><span className="topbar-brand-copy"><Title level={3}>如意 AI</Title><small>安全远程访问</small></span></a></div><div className="topbar-actions"><ThemeToggle /><Button type="text" loading={loggingOut} onClick={() => void logout()}>退出登录</Button></div></div></Layout.Header>
    <Layout.Content className="product-content selfhost-content" id="main-content">
      <div className="app-area"><div className="workspace-view"><div className="hosts-page">
        <header className="workspace-page-header"><div><Title level={2}>设备与配对</Title><Paragraph className="selfhost-account">{account} · 以主机为中心查看手机配对关系</Paragraph></div><Space className="workspace-page-actions" wrap>
          <Button onClick={() => void load()} loading={loading}>刷新</Button>
        </Space></header>
        {error && <Alert className="selfhost-error" type="error" showIcon message={error} />}

        <div className="pair-stats">
          <div className="pair-stat"><span className="pair-stat-icon is-host"><DesktopOutlined /></span><div><strong>{allHosts.length}</strong><span>主机</span></div></div>
          <div className="pair-stat"><span className="pair-stat-icon is-online"><WifiOutlined /></span><div><strong>{onlineHosts}</strong><span>在线主机</span></div></div>
          <div className="pair-stat"><span className="pair-stat-icon is-link"><LinkOutlined /></span><div><strong>{pairCount}</strong><span>配对关系</span></div></div>
          <div className="pair-stat"><span className="pair-stat-icon is-idle"><DisconnectOutlined /></span><div><strong>{unpairedCount}</strong><span>未配对设备</span></div></div>
        </div>

        <div className="pair-layout">
          <Card className="page-card pairing-card" title={<Space size={8}><DesktopOutlined /><span>主机与手机配对</span></Space>} extra={pairings ? <Text type="secondary">{pairings.hosts.length} 台主机 · {pairCount} 条关系</Text> : undefined}>
            {loading && !pairings ? <div className="pair-empty">正在读取配对关系…</div> : !pairingItems.length ? <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="还没有主机与手机完成配对" /> :
              <Collapse className="pair-collapse" ghost accordion bordered={false} defaultActiveKey={pairingItems[0]?.key} expandIconPosition="end" items={pairingItems} />}
          </Card>

          <aside className="pair-aside">
            <Card className="page-card unpaired-card" title={<Space size={8}><DisconnectOutlined /><span>未配对设备</span></Space>} extra={<Text type="secondary">{unpairedCount} 台</Text>}>
              {!unpairedCount ? <div className="pair-empty is-positive"><span className="host-status-dot is-online" /><Text type="secondary">所有设备都已完成配对</Text></div> :
                <div className="unpaired-list">
                  {unpairedPhones.map(d => <div className="unpaired-row" key={d.deviceId}><span className="pair-phone-icon"><MobileOutlined /></span><div className="pair-phone-copy"><div className="pair-phone-name-line"><Text strong className="selfhost-device-name">{d.name}</Text><Tag color={d.online ? 'green' : undefined}>{d.online ? '在线' : '离线'}</Tag></div><Text type="secondary">{platformName(d.platform)} · 尚未连接任何主机</Text></div>{!d.online && <Popconfirm title="删除离线设备" description={`删除后“${d.name}”需要重新登录才能再次连接，确定删除？`} okText="删除" cancelText="取消" okButtonProps={{ danger: true }} onConfirm={() => void removeDevice(d)}><Button className="unpaired-action" type="text" size="small" danger icon={<DeleteOutlined />} loading={removing === d.deviceId} aria-label={`删除离线设备 ${d.name}`} /></Popconfirm>}</div>)}
                  {unpairedHosts.map(d => <div className="unpaired-row" key={d.deviceId}><span className="pair-phone-icon is-host"><CloudServerOutlined /></span><div className="pair-phone-copy"><div className="pair-phone-name-line"><Text strong className="selfhost-device-name">{d.name}</Text><Tag bordered={false}>Host</Tag><Tag color={d.online ? 'green' : undefined}>{d.online ? '在线' : '离线'}</Tag></div><Text type="secondary">{platformName(d.platform)} · 还没有手机配对</Text></div>{!d.online && <Popconfirm title="删除离线主机" description={`删除后“${d.name}”需要重新登录才能再次连接，确定删除？`} okText="删除" cancelText="取消" okButtonProps={{ danger: true }} onConfirm={() => void removeDevice(d)}><Button className="unpaired-action" type="text" size="small" danger icon={<DeleteOutlined />} loading={removing === d.deviceId} aria-label={`删除离线主机 ${d.name}`} /></Popconfirm>}</div>)}
                </div>}
            </Card>
            <Card className="page-card service-card" title="服务地址">
              <Paragraph><Text code className="selfhost-address">{result?.serverUrl ?? '加载中…'}</Text></Paragraph>
              <Paragraph type="secondary">Host 和客户端使用此地址注册与连接。</Paragraph>
            </Card>
          </aside>
        </div>

        <Card className="page-card inventory-card" title="设备明细与身份管理" extra={result ? <Space size={10} wrap><Text type="secondary">{devices.filter(d => d.online).length} / {devices.length} 台在线</Text>{offlineDevices.length > 0 && <Popconfirm title="清理离线设备" description={`将删除 ${offlineDevices.length} 台离线设备身份；这些设备下次使用时需要重新登录，确定清理？`} okText="清理" cancelText="取消" okButtonProps={{ danger: true }} onConfirm={() => void cleanOffline()}><Button size="small" danger loading={cleaning}>清理离线（{offlineDevices.length}）</Button></Popconfirm>}</Space> : undefined}>
          {!error && !loading && !devices.length ? <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无设备" /> : <Table<DeviceRow> className="device-table" rowKey={d => isGroup(d) ? `group:${d.key}` : d.deviceId} columns={columns} dataSource={devices} loading={loading} pagination={false} expandable={{ rowExpandable: d => isGroup(d), expandedRowRender: d => isGroup(d) ? identityTable(d) : null }} />}
        </Card>
        {updated && <Paragraph className="selfhost-caption" type="secondary">更新于 {updated}</Paragraph>}
      </div></div></div>
    </Layout.Content><SiteFooter />
  </>
}
