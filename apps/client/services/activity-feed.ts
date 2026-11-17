import { fetchClient } from '@/lib/fetcher'

/**
 * The bell's platform activity: plans, workspaces, members, data sources,
 * quotas. The server words and links each row (`lib/activity-events.ts`
 * there), so the client only draws it. Mark-read and "Clear all" are the
 * model events' own endpoints: one watermark for the whole bell.
 */
export type ActivityAudience = 'ACCOUNT' | 'WORKSPACE' | 'ADMIN'

export interface ActivityItem {
  id: string
  /** Kept a string: a kind this build doesn't know still lists. */
  kind: string
  audience: ActivityAudience
  headline: string
  /** Where the row goes; null when there is nothing left to open. */
  href: string | null
  workspaceName: string | null
  createdAt: string
  unread: boolean
}

function buildQuery(params: Record<string, string | number | undefined>) {
  const q = new URLSearchParams()
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined) q.set(k, String(v))
  }
  const s = q.toString()
  return s ? `?${s}` : ''
}

export const activityFeedService = {
  list: (params?: {
    cursor?: string
    limit?: number
  }): Promise<{
    data: { items: ActivityItem[]; nextCursor: string | null }
  }> =>
    fetchClient(
      `/api/v1/authorized/activity${buildQuery({
        cursor: params?.cursor,
        limit: params?.limit,
      })}`,
      { method: 'GET' },
    ),

  unreadCount: (): Promise<{
    data: { count: number; pollIntervalMs: number }
  }> =>
    fetchClient('/api/v1/authorized/activity/unread-count', {
      method: 'GET',
    }),

  /** The row's X: hide one event for this user only. */
  dismiss: (eventId: string): Promise<unknown> =>
    fetchClient(`/api/v1/authorized/activity/${encodeURIComponent(eventId)}`, {
      method: 'DELETE',
    }),
}
