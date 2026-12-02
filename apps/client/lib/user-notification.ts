import type { UserNotificationItem } from '@/services/user-notification'

/** Where an account notice leads: the Plans & Billing tab. */
export const PLANS_HREF = '/settings?tab=plans'

/** The plans page warns this many days before a plan ends. */
export const EXPIRY_BANNER_DAYS = 7

const DAY_MS = 24 * 60 * 60 * 1000

function planNameOf(item: UserNotificationItem): string {
  const name = item.payload.planName
  return typeof name === 'string' && name ? name : 'subscription'
}

/** `YYYY-MM-DD` (UTC), the same form the email uses; null when absent. */
export function endDateOf(item: UserNotificationItem): string | null {
  const end = item.payload.endDate
  return typeof end === 'string' && end.length >= 10 ? end.slice(0, 10) : null
}

export function userNotificationTitle(item: UserNotificationItem): string {
  const plan = planNameOf(item)
  if (item.kind === 'SUBSCRIPTION_EXPIRED') {
    return `Your ${plan} plan has expired`
  }
  const days = item.payload.daysLeft
  if (typeof days === 'number' && days >= 0) {
    return `Your ${plan} plan ends in ${days} day${days === 1 ? '' : 's'}`
  }
  return `Your ${plan} plan is ending soon`
}

export function userNotificationDetail(item: UserNotificationItem): string {
  if (item.kind === 'SUBSCRIPTION_EXPIRED') {
    return 'Your account now uses the Free plan limits.'
  }
  const end = endDateOf(item)
  return end
    ? `Ends ${end}. After that your account moves to the Free plan limits.`
    : 'After it ends your account moves to the Free plan limits.'
}

/** Whole days until `endDate`, rounded up like the server does; null for an
 *  unparseable date. `<= 0` means it has ended. */
export function daysUntil(
  endDate: string,
  now: Date = new Date(),
): number | null {
  const end = new Date(endDate).getTime()
  if (Number.isNaN(end)) return null
  return Math.ceil((end - now.getTime()) / DAY_MS)
}
