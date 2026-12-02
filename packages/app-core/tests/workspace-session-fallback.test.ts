import { describe, expect, it } from 'vitest'
import { resolveSessionWorkspaceIds } from '../src/lib/workspace-sessions'
import { buildTreeSections, type WorkspaceItemLike } from '../src/lib/workspace-tree'
import type { RemoteSession } from '../src/types'

/**
 * 回归：宿主 workspaceList 的 sessionIds 会落后于 session/list（例如新会话刚在
 * 另一台设备创建），此时会话既不能被吞掉，也不能凭空出现在不相关的工作区。
 */
describe('workspace session fallback', () => {
  const makeSession = (sessionId: string, cwd?: string): RemoteSession => ({
    sessionId,
    updatedAt: 1,
    running: false,
    blank: false,
    title: sessionId,
    cwd,
  })

  const defaultWorkspace: WorkspaceItemLike = {
    workspaceId: 'ws-default',
    title: 'default-workspace',
    path: '/Users/x/default-workspace',
    sessionIds: [], // 快照没带上新会话
  }
  const botWorkspace: WorkspaceItemLike = {
    workspaceId: 'ws-bot',
    title: '小通 Bot',
    path: '/Users/x/home/xiaotong-bot',
    sessionIds: ['session-bot'],
  }

  const croc = makeSession('session-croc', '/Users/x/default-workspace/')
  const bot = makeSession('session-bot', '/Users/x/home/xiaotong-bot')
  const orphan = makeSession('session-orphan', '/tmp/not-a-workspace')

  it('falls back to cwd matching when workspace.sessionIds is stale', () => {
    expect(resolveSessionWorkspaceIds(croc, [defaultWorkspace, botWorkspace])).toEqual(['ws-default'])
  })

  it('prefers sessionIds over cwd and leaves unmatched sessions unassigned', () => {
    expect(resolveSessionWorkspaceIds(bot, [defaultWorkspace, botWorkspace])).toEqual(['ws-bot'])
    expect(resolveSessionWorkspaceIds(orphan, [defaultWorkspace, botWorkspace])).toEqual([])
    expect(resolveSessionWorkspaceIds(makeSession('no-cwd'), [defaultWorkspace, botWorkspace])).toEqual([])
  })

  it('renders unassigned sessions under the "其他" group instead of dropping them', () => {
    const sections = buildTreeSections({
      backend: 'harness',
      wsList: [defaultWorkspace, botWorkspace],
      filteredSessions: [croc, bot, orphan],
      backendWorkspaces: [defaultWorkspace, botWorkspace],
      expandedWorkspaces: { 'ws-default': true, 'ws-bot': true, 'unassigned:harness': true },
      visibleCounts: {},
      manualOrders: {},
      orderBy: 'updated',
      searchQuery: '',
      partitionPinned: items => items,
      pageSize: 10,
      defaultExpanded: true,
      unassignedTitle: '其他',
    })

    const unassigned = sections.find(section => section.id === 'unassigned:harness')
    expect(unassigned?.title).toBe('其他')
    expect(unassigned?.data.map(session => session.sessionId)).toEqual(['session-orphan'])

    const defaultSection = sections.find(section => section.id === 'workspace:harness:ws-default')
    expect(defaultSection?.data.map(session => session.sessionId)).toEqual(['session-croc'])
    const botSection = sections.find(section => section.id === 'workspace:harness:ws-bot')
    expect(botSection?.data.map(session => session.sessionId)).toEqual(['session-bot'])
  })

  it('does not synthesize an empty "其他" group', () => {
    const sections = buildTreeSections({
      backend: 'harness',
      wsList: [defaultWorkspace, botWorkspace],
      filteredSessions: [croc, bot],
      backendWorkspaces: [defaultWorkspace, botWorkspace],
      expandedWorkspaces: {},
      visibleCounts: {},
      manualOrders: {},
      orderBy: 'updated',
      searchQuery: '',
      partitionPinned: items => items,
      defaultExpanded: true,
      unassignedTitle: '其他',
    })
    expect(sections.some(section => section.id === 'unassigned:harness')).toBe(false)
  })
})
