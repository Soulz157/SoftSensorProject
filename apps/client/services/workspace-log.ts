import { fetchClient } from '@/lib/fetcher'

/**
 * The workspace Activity log: who did what in a workspace. The server words
 * each row (`sentence`) from structured details written in the same
 * transaction as the action, so the client only draws it.
 */
export type LogCategory =
  | 'MEMBERS'
  | 'SETTINGS'
  | 'DATA'
  | 'MODELS'
  | 'CANVAS'
  | 'ALERTS'

export interface LogChange {
  field: string
  from?: string | null
  to?: string | null
}

/** Names and numbers only — the server never sends an e-mail address. */
export interface LogDetails {
  subject?: string
  target?: string
  from?: string | null
  to?: string | null
  changed?: LogChange[]
  version?: number
  detail?: string
}

export interface WorkspaceLogEntry {
  id: string
  /** Kept a string: an action a newer server adds still lists. */
  action: string
  category: LogCategory
  sentence: string
  actor: { id: string; name: string }
  details: LogDetails
  createdAt: string
}

export interface WorkspaceLogPage {
  items: WorkspaceLogEntry[]
  total: number
  page: number
  limit: number
  /** Everyone who has acted in this workspace: the "who" filter's choices. */
  actors: { id: string; name: string }[]
}

export interface WorkspaceLogQuery {
  page?: number
  limit?: number
  userId?: string
  category?: LogCategory
  /** Plant-local days, YYYY-MM-DD, inclusive. */
  from?: string
  to?: string
}

export const workspaceLogService = {
  list: (
    workspaceId: string,
    q: WorkspaceLogQuery = {},
  ): Promise<{ data: WorkspaceLogPage }> => {
    const params = new URLSearchParams()
    for (const [k, v] of Object.entries(q)) {
      if (v !== undefined && v !== '') params.set(k, String(v))
    }
    const qs = params.toString()
    return fetchClient(
      `/api/v1/authorized/workspace/${encodeURIComponent(workspaceId)}/logs${
        qs ? `?${qs}` : ''
      }`,
      { method: 'GET' },
    )
  },
}
