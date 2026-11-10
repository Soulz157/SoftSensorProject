import { fetchClient } from '@/lib/fetcher'
import type { NotificationSeverity } from '@/types'

const base = '/api/v1/authorized/me/notifications'

/** An account-level notice (today: subscription expiry). Not tied to a
 *  workspace or a model, unlike `NotificationEventItem`. */
export interface UserNotificationItem {
  id: string
  /** 'SUBSCRIPTION_EXPIRING' | 'SUBSCRIPTION_EXPIRED'. Kept a string so an
   *  unknown future kind still lists instead of failing to parse. */
  kind: string
  severity: NotificationSeverity
  /** { subscriptionId, planName, endDate, daysLeft } — read defensively. */
  payload: Record<string, unknown>
  read: boolean
  createdAt: string
}

export const userNotificationService = {
  list: (): Promise<{
    data: { items: UserNotificationItem[]; unreadCount: number }
  }> => fetchClient(base, { method: 'GET' }),

  /** No ids = every unread notice. */
  markRead: (ids?: string[]): Promise<unknown> =>
    fetchClient(`${base}/read`, {
      method: 'POST',
      body: JSON.stringify(ids ? { ids } : {}),
    }),

  getPreferences: (): Promise<{
    data: { subscriptionEmailOptIn: boolean }
  }> => fetchClient(`${base}/preferences`, { method: 'GET' }),

  updatePreferences: (
    subscriptionEmailOptIn: boolean,
  ): Promise<{ data: { subscriptionEmailOptIn: boolean } }> =>
    fetchClient(`${base}/preferences`, {
      method: 'PATCH',
      body: JSON.stringify({ subscriptionEmailOptIn }),
    }),
}
