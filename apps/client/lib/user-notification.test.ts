import { describe, it, expect } from 'vitest'
import {
  daysUntil,
  endDateOf,
  userNotificationDetail,
  userNotificationTitle,
} from './user-notification'
import type { UserNotificationItem } from '@/services/user-notification'

const base: UserNotificationItem = {
  id: 'un-1',
  kind: 'SUBSCRIPTION_EXPIRING',
  severity: 'WARNING',
  payload: {
    planName: 'PRO',
    endDate: '2026-11-17T00:00:00.000Z',
    daysLeft: 7,
  },
  read: false,
  createdAt: '2026-11-10T00:00:00.000Z',
}

describe('userNotificationTitle', () => {
  it('names the plan and the days left, singular at 1', () => {
    expect(userNotificationTitle(base)).toBe('Your PRO plan ends in 7 days')
    expect(
      userNotificationTitle({
        ...base,
        payload: { ...base.payload, daysLeft: 1 },
      }),
    ).toBe('Your PRO plan ends in 1 day')
  })

  it('says expired for an expired notice', () => {
    expect(
      userNotificationTitle({ ...base, kind: 'SUBSCRIPTION_EXPIRED' }),
    ).toBe('Your PRO plan has expired')
  })

  it('falls back to generic wording from a malformed payload', () => {
    const item = { ...base, payload: {} }
    expect(userNotificationTitle(item)).toBe(
      'Your subscription plan is ending soon',
    )
  })
})

describe('userNotificationDetail', () => {
  it('states the end date and what happens after', () => {
    expect(userNotificationDetail(base)).toBe(
      'Ends 2026-11-17. After that your account moves to the Free plan limits.',
    )
  })

  it('states the Free plan limits for an expired plan', () => {
    expect(
      userNotificationDetail({ ...base, kind: 'SUBSCRIPTION_EXPIRED' }),
    ).toBe('Your account now uses the Free plan limits.')
  })

  it('still reads without an end date', () => {
    expect(userNotificationDetail({ ...base, payload: {} })).toContain(
      'Free plan limits',
    )
  })
})

describe('endDateOf', () => {
  it('is the UTC date part, or null when absent', () => {
    expect(endDateOf(base)).toBe('2026-11-17')
    expect(endDateOf({ ...base, payload: {} })).toBeNull()
  })
})

describe('daysUntil', () => {
  const now = new Date('2026-11-10T00:00:00.000Z')

  it('rounds a partial day up, like the server', () => {
    expect(daysUntil('2026-11-16T12:00:00.000Z', now)).toBe(7)
    expect(daysUntil('2026-11-17T00:00:00.000Z', now)).toBe(7)
  })

  it('is 0 at the end and negative after it', () => {
    expect(daysUntil('2026-11-10T00:00:00.000Z', now)).toBe(0)
    expect(daysUntil('2026-11-08T00:00:00.000Z', now)).toBe(-2)
  })

  it('is null for an unparseable date', () => {
    expect(daysUntil('not a date', now)).toBeNull()
  })
})
