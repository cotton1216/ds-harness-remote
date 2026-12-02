// Simplified upstream HostsPage + product AppHeader. No remote/open/admin actions.
import { Alert, Button, Card, Empty, Input, Layout, Popconfirm, Space, Table, Tag, Typography } from 'antd'
import { DeleteOutlined, EditOutlined } from '@ant-design/icons'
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
  useEffect(() => { void load() }, [load])
  async function logout() {
    setLoggingOut(true)
    try { await api('/auth/logout', {}); onSignedOut() }
    catch (err) { setError(err instanceof Error ? err.message : '退出失败，请重试。') }
    finally { setLoggingOut(false) }
  }
  const devices = groupDevices(result?.items ?? [])
  const columns: TableColumnsType<DeviceRow> = [
    {
      title: '设备名称', dataIndex: 'name', key: 'name', render: (name: string, d) => isGroup(d)
        ? <Space size={8}><span className={`host-status-dot ${d.online ? 'is-online' : ''}`} /><Text strong className="selfhost-device-name">{name}</Text><Tag color="blue">桌面双身份</Tag></Space>
        : renaming?.deviceId === d.deviceId
        ? <Space size={6}>
            <Input size="small" value={newName} autoFocus maxLength={80} style={{ width: 200 }} onChange={event => setNewName(event.target.value)} onPressEnter={() => void submitRename()} onKeyDown={event => { if (event.key === 'Escape') setRenaming(undefined) }} />
            <Button size="small" type="primary" loading={savingName} onClick={() => void submitRename()}>保存</Button>
            <Button size="small" onClick={() => setRenaming(undefined)}>取消</Button>
          </Space>
        : <Space size={10}><span className={`host-status-dot ${d.online ? 'is-online' : ''}`} /><Text strong className="selfhost-device-name">{name}</Text><Button type="text" size="small" icon={<EditOutlined />} aria-label="修改设备名称" onClick={() => { setRenaming(d); setNewName(d.name) }} /></Space>,
    },
    { title: '状态', dataIndex: 'online', key: 'online', render: (online: boolean) => online ? <Tag color="green">在线</Tag> : <Tag>离线</Tag> },
    { title: '角色', key: 'role', render: (_: unknown, d) => isGroup(d) ? <Space size={4}><Tag>Host</Tag><Tag>客户端</Tag></Space> : <Tag>{d.role === 'host' ? 'Host' : '客户端'}</Tag> },
    { title: '系统', dataIndex: 'platform', key: 'platform', render: (platform: string) => platformName(platform) },
    { title: '客户端版本', key: 'clientVersion', render: (_: unknown, d) => isGroup(d) ? <Text type="secondary">{d.client.clientVersion} / {d.host.clientVersion}</Text> : d.clientVersion },
    { title: '工作端版本', key: 'harnessVersion', render: (_: unknown, d) => isGroup(d) ? (d.host.harnessVersion || '—') : (d.harnessVersion || '—') },
    {
      title: '操作', key: 'actions', render: (_: unknown, d) => isGroup(d) ? <Text type="secondary">展开后按身份处理</Text> : <Popconfirm title="删除设备" description={`删除后“${d.name}”需要重新登录才能再次连接，确定删除？`} okText="删除" cancelText="取消" okButtonProps={{ danger: true }} onConfirm={() => removeDevice(d)}>
        <Button type="text" size="small" danger icon={<DeleteOutlined />} loading={removing === d.deviceId} disabled={Boolean(removing) && removing !== d.deviceId} aria-label={`删除设备 ${d.name}`}>删除</Button>
      </Popconfirm>,
    },
  ]
  return <>
    <Layout.Header className="topbar product-topbar"><div className="topbar-inner"><div className="topbar-brand-group is-product"><a className="topbar-brand" href="/" aria-label="返回首页"><img className="topbar-brand-mark" src="/brand-ruyi.png" alt="" width="40" height="40" /><span className="topbar-brand-copy"><Title level={3}>如意 AI</Title><small>安全远程访问</small></span></a></div><div className="topbar-actions"><ThemeToggle /><Button type="text" loading={loggingOut} onClick={() => void logout()}>退出登录</Button></div></div></Layout.Header>
    <Layout.Content className="product-content selfhost-content" id="main-content">
      <div className="app-area"><div className="workspace-view"><div className="hosts-page">
        <header className="workspace-page-header"><div><Title level={2}>我的设备</Title><Paragraph className="selfhost-account">{account}</Paragraph></div><Space className="workspace-page-actions" wrap><Button onClick={() => void load()} loading={loading}>刷新</Button></Space></header>
        {error && <Alert className="selfhost-error" type="error" showIcon message={error} />}
        <Card className="page-card selfhost-connection" title="服务地址"><Paragraph><Text code className="selfhost-address">{result?.serverUrl ?? '加载中…'}</Text></Paragraph><Paragraph>Host 和客户端使用此地址。</Paragraph></Card>
        <Card className="page-card hosts-list-card" title="设备状态" extra={result ? <Text type="secondary">{devices.filter(d => d.online).length} / {devices.length} 台在线</Text> : undefined}>
          {!error && !loading && !devices.length ? <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无设备" /> : <Table<DeviceRow> rowKey={d => isGroup(d) ? `group:${d.key}` : d.deviceId} columns={columns} dataSource={devices} loading={loading} pagination={false} scroll={{ x: 'max-content' }} expandable={{ rowExpandable: d => isGroup(d), expandedRowRender: d => isGroup(d) ? <Table<Device> rowKey="deviceId" size="small" pagination={false} dataSource={d.children} columns={[{ title: '设备名称', dataIndex: 'name', key: 'name' }, { title: '状态', dataIndex: 'online', key: 'online', render: (online: boolean) => online ? '在线' : '离线' }, { title: '角色', key: 'role', render: (_: unknown, child: Device) => child.role === 'host' ? 'Host' : '客户端' }, { title: '客户端版本', dataIndex: 'clientVersion', key: 'clientVersion' }, { title: '操作', key: 'actions', render: (_: unknown, child: Device) => <Popconfirm title="删除身份" description={`删除“${child.name}”的${child.role === 'host' ? ' Host' : '客户端'}身份？`} okText="删除" cancelText="取消" okButtonProps={{ danger: true }} onConfirm={() => removeDevice(child)}><Button type="text" size="small" danger loading={removing === child.deviceId}>删除</Button></Popconfirm> }]} /> : null }} />}
        </Card>
        <Card className="page-card hosts-list-card" title="主机与手机配对" extra={pairings ? <Text type="secondary">{pairings.hosts.reduce((n, h) => n + h.clients.length, 0)} 条配对关系</Text> : undefined}>
          {!pairings?.hosts.length ? <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="还没有主机注册" /> : pairings.hosts.map(({ host, clients }) =>
            <div key={host.deviceId} style={{ padding: '14px 0', borderBottom: '1px solid var(--dsh-border, #e5e7eb)' }}>
              <Space size={8} wrap><span className={`host-status-dot ${host.online ? 'is-online' : ''}`} /><Text strong>{host.name}</Text><Tag>Host</Tag><Text type="secondary">{platformName(host.platform)} · {clients.length} 台手机</Text></Space>
              <div style={{ marginTop: 8, paddingLeft: 18 }}>
                {clients.length === 0 ? <Text type="secondary">还没有手机连接过这台主机。</Text> : clients.map(({ device, authorization, lastPairedAt, count }) =>
                  <div key={device.deviceId} style={{ marginBottom: 6 }}>
                    <Space size={6} wrap><span className={`host-status-dot ${device.online ? 'is-online' : ''}`} /><Text>{device.name}</Text><Tag color={device.online ? 'green' : undefined}>{device.online ? '在线' : '离线'}</Tag><Tag color={authorization === 'guest' ? 'gold' : 'blue'}>{authorization === 'guest' ? '访客码' : '同账号'}</Tag><Text type="secondary">最近配对 {new Date(lastPairedAt).toLocaleString('zh-CN')} · 共 {count} 次</Text></Space>
                  </div>)}
              </div>
            </div>)}
          {pairings?.unpairedClients.length ? <div style={{ paddingTop: 14 }}><Text strong>尚未配对的手机</Text><div style={{ marginTop: 8 }}><Space size={[6, 6]} wrap>{pairings.unpairedClients.map(d => <Tag key={d.deviceId}>{d.name}{d.online ? ' · 在线' : ''}</Tag>)}</Space></div></div> : null}
        </Card>
        {updated && <Paragraph className="selfhost-caption" type="secondary">更新于 {updated}</Paragraph>}
      </div></div></div>
    </Layout.Content><SiteFooter />
  </>
}
