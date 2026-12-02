import type { RemoteSession, WorkspaceView } from '../types'

/** Harness retains archived IDs in its workspace catalog for later restoration. */
export function getVisibleWorkspaceSessions(
  workspace: WorkspaceView,
  sessions: readonly RemoteSession[],
  archivedSessionIds: readonly string[],
): RemoteSession[] {
  const archived = new Set(archivedSessionIds)
  const byId = new Map(sessions.map(session => [session.sessionId, session]))
  return workspace.sessionIds.flatMap(id => {
    const session = byId.get(id)
    return session === undefined || archived.has(id) ? [] : [session]
  })
}

/** Match Host paths without treating POSIX backslashes as separators (mirrors workspace-tree.folderPath). */
function normalizedPath(path: string): string {
  const windows = /^[A-Za-z]:[/\\]/.test(path) || path.startsWith('\\\\')
  return (windows ? path.replaceAll('\\', '/') : path).replace(/\/+$/, '')
}

/**
 * Resolve which workspaces own a session.
 *
 * The Host catalog is the source of truth, but it can lag behind session/list:
 * a session created on another device may already be returned by session/list
 * while every workspace's `sessionIds` still predates it. Relying on
 * `sessionIds` alone makes such sessions disappear from the drawer entirely,
 * so fall back to matching the session's `cwd` against workspace paths.
 */
export function resolveSessionWorkspaceIds(
  session: RemoteSession,
  workspaces: readonly Pick<WorkspaceView, 'workspaceId' | 'path' | 'sessionIds'>[],
): string[] {
  const owners: string[] = []
  for (const workspace of workspaces) {
    if (workspace.sessionIds.includes(session.sessionId)) owners.push(workspace.workspaceId)
  }
  if (owners.length > 0) return owners
  if (!session.cwd) return []
  const cwd = normalizedPath(session.cwd)
  if (!cwd) return []
  return workspaces
    .filter(workspace => workspace.path && normalizedPath(workspace.path) === cwd)
    .map(workspace => workspace.workspaceId)
}
