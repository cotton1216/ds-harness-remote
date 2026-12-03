// 中继管理台的设备页：概览 → 主机配对 → 设备身份，三层结构。
// 只保留查看、改名、删除、解除配对与封禁，不提供远程会话入口。
import { Alert, Button, Card, Collapse, Empty, Input, Layout, Popconfirm, Space, Table, Tag, Tooltip, Typography } from 'antd'
import {
  CheckCircleOutlined, CloudServerOutlined, CopyOutlined, DeleteOutlined, DesktopOutlined,
  DisconnectOutlined, EditOutlined, LinkOutlined, MobileOutlined, SafetyCertificateOutlined,
  StopOutlined, WifiOutlined,
} from '@ant-design/icons'
import type { TableColumnsType } from 'antd'
import { useCallback, useEffect, useState } from 'react'
import { api, RequestError, type Device, type DeviceList, type PairingList } from './api'
import { ThemeToggle } from './ThemeToggle'
import { SiteFooter } from './SiteFooter'
const { Paragraph, Text, Title } = Typography

// identities 不能叫 children：rc-table 会把 `children` 当成树形子节点，
// 与 expandedRowRender 同时出现时会重复渲染并触发 nested Table 警告。
type DeviceGroup = { key: string; name: string; platform: string; online: boolean; host: Device; client: Device; identities: Device[] }
type DeviceRow = Device | DeviceGroup
const isGroup = (d: DeviceRow): d is DeviceGroup => 'key' in d
const platformName = (platform: string) => ({ darwin: 'macOS', win32: 'Windows', linux: 'Linux', android: 'Android', ios: 'iOS' })[platform] ?? platform
const timeText = (value?: number) => value ? new Date(value).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—'

// 同一台桌面机在同一进程里注册了 Host 和 Client 两条身份。后台按名称合并成
// 一行「桌面双身份」，展开后仍能分别改名/删除，避免看起来像两台设备。
// 合并后必须把两条原始身份都标记掉，否则它们会继续以独立行出现在列表里。
function groupDevices(items: Device[]): DeviceRow[] {
  const hosts = new Map<string, Device>(), clients = new Map<string, Device>()
  for (const d of items) (d.role === 'host' ? hosts : clients).set(d.name.trim().toLowerCase(), d)
  const matched = new Set<string>(), rows: DeviceRow[] = []
  for (const [key, host] of hosts) {
    // 桌面端两条身份通常同名；部分版本会给客户端加后缀（如 "XBB-4.local 客户端"），
    // 也按同一台机器合并。只接受一个匹配，避免把同名手机误并进来。
    const client = clients.get(key) ?? [...clients.values()].find(c => !matched.has(c.deviceId) && c.name.trim().toLowerCase().startsWith(`${key} `))
    if (!client) continue
    matched.add(host.deviceId); matched.add(client.deviceId)
    rows.push({ key, name: host.name, platform: host.platform, online: host.online || client.online, host, client, identities: [host, client] })
  }
  for (const d of items) if (!matched.has(d.deviceId)) rows.push(d)
  return rows.sort((a, b) => Number(isGroup(b) ? b.online : b.online) - Number(isGroup(a) ? a.online : a.online))
}

function StatusDot({ online }: { online: boolean }) {
  return <span className={`host-status-dot ${online ? 'is-online' : ''}`} aria-hidden="true" />
}

function StatusText({ online }: { online: boolean }) {
  return <span className={`device-state ${online ? 'is-online' : ''}`}>{online ? '在线' : '离线'}</span>
}

export function DevicesPage({ account, onSignedOut }: { account: string; onSignedOut: () => void }) {
  const [result, setResult] = useState<DeviceList>()
  const [pairings, setPairings] = useState<PairingList>()
  const [loading, setLoading] = useState(true)
  const [loggingOut, setLoggingOut] = useState(false)
  const [error, setError] = useState('')
  const [updated, setUpdated] = useState('')
  const [copied, setCopied] = useState(false)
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
  async function copyAddress() {
    const address = result?.serverUrl
    if (!address) return
    try {
      // navigator.clipboard 只在安全上下文可用；中继也可能以 http 暴露在内网，
      // 这时退回隐藏 textarea + execCommand，避免复制按钮直接报错。
      if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(address)
      else {
        const area = document.createElement('textarea')
        area.value = address
        area.style.position = 'fixed'; area.style.opacity = '0'
        document.body.appendChild(area); area.select()
        const ok = document.execCommand('copy')
        area.remove()
        if (!ok) throw new Error('copy failed')
      }
      setCopied(true); window.setTimeout(() => setCopied(false), 1600)
    } catch { setError('复制失败，请手动选中地址复制。') }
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
  const blockedCount = pairings?.hosts.reduce((n, h) => n + h.blockedClients.length, 0) ?? 0
  const onlineHosts = allHosts.filter(h => h.online).length
  const unpairedCount = unpairedHosts.length + unpairedPhones.length
  const offlineDevices = (result?.items ?? []).filter(d => !d.online)
  const pendingCount = blockedCount + offlineDevices.length + unpairedCount

  const nameCell = (d: DeviceRow) => isGroup(d)
    ? <Space size={8} className="device-name-cell"><StatusDot online={d.online} /><Text strong className="selfhost-device-name">{d.name}</Text><Tag color="blue">桌面双身份</Tag></Space>
    : renaming?.deviceId === d.deviceId
    ? <Space size={6} wrap>
        <Input size="small" value={newName} autoFocus maxLength={80} style={{ width: 180 }} onChange={event => setNewName(event.target.value)} onPressEnter={() => void submitRename()} onKeyDown={event => { if (event.key === 'Escape') setRenaming(undefined) }} />
        <Button size="small" type="primary" loading={savingName} onClick={() => void submitRename()}>保存</Button>
        <Button size="small" onClick={() => setRenaming(undefined)}>取消</Button>
      </Space>
    : <Space size={8} className="device-name-cell"><StatusDot online={d.online} /><Text strong className="selfhost-device-name">{d.name}</Text><Tooltip title="修改设备名称"><Button type="text" size="small" icon={<EditOutlined />} aria-label="修改设备名称" onClick={() => { setRenaming(d); setNewName(d.name) }} /></Tooltip></Space>

  const columns: TableColumnsType<DeviceRow> = [
    { title: '设备名称', dataIndex: 'name', key: 'name', render: (_: string, d) => nameCell(d) },
    { title: '状态', dataIndex: 'online', key: 'online', width: 88, responsive: ['sm'], render: (online: boolean) => <StatusText online={online} /> },
    { title: '角色', key: 'role', width: 130, responsive: ['sm'], render: (_: unknown, d) => isGroup(d) ? <Space size={4}><Tag>Host</Tag><Tag>客户端</Tag></Space> : <Tag>{d.role === 'host' ? 'Host' : '客户端'}</Tag> },
    { title: '系统', dataIndex: 'platform', key: 'platform', width: 96, responsive: ['md'], render: (platform: string) => platformName(platform) },
    { title: '客户端版本', key: 'clientVersion', width: 140, responsive: ['lg'], render: (_: unknown, d) => isGroup(d) ? d.client.clientVersion : d.clientVersion },
    { title: '工作端版本', key: 'harnessVersion', width: 120, responsive: ['lg'], render: (_: unknown, d) => isGroup(d) ? (d.host.harnessVersion || '—') : (d.harnessVersion || '—') },
    {
      title: '操作', key: 'actions', width: 96, render: (_: unknown, d) => isGroup(d) ? <Text type="secondary" className="device-expand-text">展开</Text> : <Popconfirm title="删除设备" description={`删除后“${d.name}”需要重新登录才能再次连接，确定删除？`} okText="删除" cancelText="取消" okButtonProps={{ danger: true }} onConfirm={() => removeDevice(d)}>
        <Button type="text" size="small" danger icon={<DeleteOutlined />} loading={removing === d.deviceId} disabled={Boolean(removing) && removing !== d.deviceId} aria-label={`删除设备 ${d.name}`}>删除</Button>
      </Popconfirm>,
    },
  ]

  const hostItems = (pairings?.hosts ?? []).map(({ host, clients, blockedClients }) => ({
    key: host.deviceId,
    label: <div className="pair-host-head">
      <div className="pair-host-identity">
        <StatusDot online={host.online} />
        <div className="pair-host-copy">
          <div className="pair-host-name-line"><Text strong ellipsis className="pair-host-name">{host.name}</Text><Tag bordered={false}>Host</Tag></div>
          <Text type="secondary" className="pair-host-meta">{platformName(host.platform)} · {clients.length} 台手机配对{blockedClients.length ? ` · ${blockedClients.length} 台封禁` : ''}</Text>
        </div>
      </div>
      <div className="pair-host-side">
        <StatusText online={host.online} />
        <Text type="secondary" className="pair-host-time">最近活跃 {timeText(host.lastSeenAt)}</Text>
      </div>
    </div>,
    children: <div className="pair-phone-list">
      {clients.map(({ device, authorization, lastPairedAt, count }) => (
        <div className="pair-phone-row" key={device.deviceId}>
          <div className="pair-phone-main">
            <span className="pair-phone-icon"><MobileOutlined /></span>
            <div className="pair-phone-copy">
              <div className="pair-phone-name-line"><Text strong className="selfhost-device-name">{device.name}</Text><StatusText online={device.online} /></div>
              <Text type="secondary" className="pair-phone-meta">{platformName(device.platform)} · 客户端 {device.clientVersion} · 最近配对 {timeText(lastPairedAt)} · 共 {count} 次</Text>
            </div>
          </div>
          <div className="pair-phone-side">
            <Tag color={authorization === 'guest' ? 'gold' : 'blue'}>{authorization === 'guest' ? '访客码' : '同账号'}</Tag>
            <div className="pair-phone-actions">
              <Popconfirm
                title="解除配对"
                description={`解除“${device.name}”与“${host.name}”的配对？当前连接会断开，手机端需要重新手动连接这台主机。`}
                okText="解除" cancelText="取消" okButtonProps={{ danger: true }}
                onConfirm={() => void removePairing(host.deviceId, device.deviceId)}
              >
                <Button type="text" size="small" loading={unlinking === `${host.deviceId}/${device.deviceId}`} aria-label={`解除 ${device.name} 与 ${host.name} 的配对`}>解除</Button>
              </Popconfirm>
              <Popconfirm
                title="封禁这台手机"
                description={`封禁后“${device.name}”将无法再连接“${host.name}”，当前连接会立即断开；解除封禁后仍需手机端手动重连。`}
                okText="封禁" cancelText="取消" okButtonProps={{ danger: true }}
                onConfirm={() => void blockPairing(host.deviceId, device.deviceId)}
              >
                <Button className="pair-danger-action" type="text" size="small" icon={<StopOutlined />} loading={blocking === `${host.deviceId}/${device.deviceId}`} aria-label={`封禁 ${device.name} 连接 ${host.name}`}>封禁</Button>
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
              <Text type="secondary" className="pair-phone-meta">{platformName(device.platform)} · {device.online ? '在线' : '离线'} · 连接被拒绝 · 封禁于 {timeText(blockedAt)}</Text>
            </div>
          </div>
          <div className="pair-phone-side">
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
      {!clients.length && !blockedClients.length && <div className="pair-empty"><Text type="secondary">这台主机还没有手机连接过</Text></div>}
    </div>,
  }))

  // 双身份展开后不用嵌套 Table：外层表已经在「展开」上下文里，再套一层表头和滚动条
  // 既增加视觉噪音，也会触发 antd 的 nested Table 警告。这里用紧凑的身份行。
  const identityList = (group: DeviceGroup) => <div className="identity-list">
    {group.identities.map(child => (
      <div className="identity-row" key={child.deviceId}>
        <Tag bordered={false} className="identity-role">{child.role === 'host' ? 'Host' : '客户端'}</Tag>
        <div className="identity-name"><Text strong className="selfhost-device-name">{child.name}</Text><StatusText online={child.online} /></div>
        <Text type="secondary" className="identity-platform">{platformName(child.platform)}</Text>
        <Text type="secondary" className="identity-version">客户端 {child.clientVersion}</Text>
        <Popconfirm title="删除身份" description={`删除“${child.name}”的${child.role === 'host' ? ' Host' : '客户端'}身份？`} okText="删除" cancelText="取消" okButtonProps={{ danger: true }} onConfirm={() => removeDevice(child)}>
          <Button type="text" size="small" danger loading={removing === child.deviceId}>删除</Button>
        </Popconfirm>
      </div>
    ))}
  </div>

  return <>
    <Layout.Header className="topbar product-topbar"><div className="topbar-inner"><div className="topbar-brand-group is-product"><a className="topbar-brand" href="/" aria-label="返回首页"><img className="topbar-brand-mark" src="/brand-ruyi.png" alt="" width="40" height="40" /><span className="topbar-brand-copy"><Title level={3}>如意 AI</Title><small>安全远程访问</small></span></a></div><div className="topbar-actions"><ThemeToggle /><Button type="text" loading={loggingOut} onClick={() => void logout()}>退出登录</Button></div></div></Layout.Header>
    <Layout.Content className="product-content selfhost-content" id="main-content">
      <div className="app-area"><div className="workspace-view"><div className="device-page">
        <header className="workspace-page-header"><div><Title level={2}>设备与配对</Title><Paragraph className="selfhost-account">{account} · 查看主机、手机配对与设备身份</Paragraph></div><Space className="workspace-page-actions" wrap><Button onClick={() => void load()} loading={loading}>刷新</Button></Space></header>
        {error && <Alert className="selfhost-error" type="error" showIcon message={error} closable onClose={() => setError('')} />}

        <div className="overview-grid" aria-label="设备概览">
          <div className="overview-card"><span className="overview-icon is-host"><DesktopOutlined /></span><div className="overview-copy"><strong>{allHosts.length}</strong><span>主机</span></div><Text type="secondary" className="overview-note">{onlineHosts} 台在线</Text></div>
          <div className="overview-card"><span className="overview-icon is-link"><LinkOutlined /></span><div className="overview-copy"><strong>{pairCount}</strong><span>手机配对</span></div><Text type="secondary" className="overview-note">{pairings?.hosts.length ?? 0} 台主机</Text></div>
          <div className="overview-card"><span className="overview-icon is-blocked"><StopOutlined /></span><div className="overview-copy"><strong>{blockedCount}</strong><span>已封禁手机</span></div><Text type="secondary" className="overview-note">需手动解封</Text></div>
          <div className="overview-card"><span className="overview-icon is-idle"><DisconnectOutlined /></span><div className="overview-copy"><strong>{offlineDevices.length}</strong><span>离线设备</span></div><Text type="secondary" className="overview-note">可清理</Text></div>
        </div>

        <div className="connection-strip">
          <span className="connection-icon"><CloudServerOutlined /></span>
          <div className="connection-copy"><span className="connection-label">服务地址</span><Text code className="selfhost-address">{result?.serverUrl ?? '加载中…'}</Text></div>
          <Text type="secondary" className="connection-hint">Host 和客户端使用此地址注册与连接</Text>
          <Button className="connection-copy-button" size="small" icon={copied ? <CheckCircleOutlined /> : <CopyOutlined />} disabled={!result?.serverUrl} onClick={() => void copyAddress()}>{copied ? '已复制' : '复制'}</Button>
        </div>

        <div className="pair-layout">
          <Card className="page-card pairing-card" title={<Space size={8}><DesktopOutlined /><span>主机与手机配对</span></Space>} extra={pairings ? <Text type="secondary">{pairings.hosts.length} 台主机 · {pairCount} 条配对</Text> : undefined}>
            {loading && !pairings ? <div className="pair-empty">正在读取配对关系…</div>
              : !hostItems.length ? <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="还没有主机注册" />
              : <Collapse className="pair-collapse" ghost bordered={false} defaultActiveKey={hostItems.map(item => item.key)} expandIconPosition="end" items={hostItems} />}
          </Card>

          <aside className="pair-aside">
            <Card className="page-card pending-card" title={<Space size={8}><WifiOutlined /><span>待处理</span></Space>} extra={<Text type="secondary">{pendingCount} 项</Text>}>
              {!pendingCount ? <div className="pending-empty"><CheckCircleOutlined /><Text type="secondary">所有设备状态正常</Text></div> : <div className="pending-list">
                {blockedCount > 0 && <div className="pending-row"><span className="pending-icon is-blocked"><StopOutlined /></span><div className="pending-copy"><Text strong>{blockedCount} 台手机被禁止连接主机</Text><Text type="secondary">在主机卡片中找到对应手机后解封</Text></div></div>}
                {offlineDevices.length > 0 && <div className="pending-row"><span className="pending-icon is-idle"><DisconnectOutlined /></span><div className="pending-copy"><Text strong>{offlineDevices.length} 台设备离线</Text><Text type="secondary">长期离线可清理，设备需重新登录</Text></div><Popconfirm title="清理离线设备" description={`将删除 ${offlineDevices.length} 台离线设备身份；这些设备下次使用时需要重新登录，确定清理？`} okText="清理" cancelText="取消" okButtonProps={{ danger: true }} onConfirm={() => void cleanOffline()}><Button size="small" danger loading={cleaning}>清理</Button></Popconfirm></div>}
                {unpairedPhones.length > 0 && <div className="pending-row"><span className="pending-icon is-host"><MobileOutlined /></span><div className="pending-copy"><Text strong>{unpairedPhones.length} 台手机还没有配对</Text><Text type="secondary">{unpairedPhones.map(d => d.name).join('、')}</Text></div></div>}
                {unpairedHosts.length > 0 && <div className="pending-row"><span className="pending-icon is-host"><CloudServerOutlined /></span><div className="pending-copy"><Text strong>{unpairedHosts.length} 台主机还没有手机配对</Text><Text type="secondary">在手机端连接一次后会自动生成配对</Text></div></div>}
              </div>}
            </Card>
          </aside>
        </div>

        <Card className="page-card inventory-card" title={<Space size={8}><SafetyCertificateOutlined /><span>设备身份</span></Space>} extra={result ? <Text type="secondary">{devices.filter(d => d.online).length} / {devices.length} 台在线</Text> : undefined}>
          <Paragraph className="inventory-hint" type="secondary">用于改名、删除身份和清理离线记录；日常连接与配对在上方完成。</Paragraph>
          {!error && !loading && !devices.length ? <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无设备" /> : <Table<DeviceRow> className="device-table" rowKey={d => isGroup(d) ? `group:${d.key}` : d.deviceId} columns={columns} dataSource={devices} loading={loading} pagination={false} expandable={{ rowExpandable: d => isGroup(d), expandedRowRender: d => isGroup(d) ? identityList(d) : null }} />}
        </Card>
        {updated && <Paragraph className="selfhost-caption" type="secondary">更新于 {updated}</Paragraph>}
      </div></div></div>
    </Layout.Content><SiteFooter />
  </>
}
