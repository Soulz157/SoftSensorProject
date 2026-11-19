import { describe, it, expect } from 'vitest'
import {
  describePlanPeriod,
  usersSummarySegments,
} from '@/lib/user-plan-period'
import type { AdminUserPlan } from '@/types'

const NOW = new Date('2026-11-19T00:00:00.000Z')
const day = (n: number) => new Date(NOW.getTime() + n * 86_400_000)

const plan = (
  over: Partial<AdminUserPlan> & { name?: string } = {},
): AdminUserPlan => ({
  status: 'ACTIVE',
  startDate: day(-10).toISOString(),
  endDate: day(20).toISOString(),
  plan: { id: 'p', name: over.name ?? 'PRO' },
  ...over,
})

describe('describePlanPeriod', () => {
  it('is "none" for a user who never had a plan', () => {
    expect(describePlanPeriod(undefined, NOW)).toMatchObject({
      state: 'none',
      planName: null,
      daysLeft: null,
    })
  })

  it('FREE has no expiry, whatever its dates say', () => {
    const p = describePlanPeriod(plan({ name: 'FREE' }), NOW)
    expect(p).toMatchObject({ state: 'free', planName: 'FREE', daysLeft: null })
    expect(p.headline).toBe('No expiry')
  })

  it('counts whole days left, rounded UP like the expiry notices', () => {
    // 6.2 days left reads as 7: never fewer days than there really are.
    const p = describePlanPeriod(
      plan({ endDate: new Date(NOW.getTime() + 6.2 * 86_400_000).toISOString() }),
      NOW,
    )
    expect(p.daysLeft).toBe(7)
    expect(p.headline).toBe('7 days left')
  })

  it('says "1 day left", not "1 days left"', () => {
    const p = describePlanPeriod(plan({ endDate: day(1).toISOString() }), NOW)
    expect(p.headline).toBe('1 day left')
  })

  it('is running beyond 30 days and ending within 30 (the notice band)', () => {
    expect(
      describePlanPeriod(plan({ endDate: day(31).toISOString() }), NOW).state,
    ).toBe('running')
    expect(
      describePlanPeriod(plan({ endDate: day(30).toISOString() }), NOW).state,
    ).toBe('ending')
  })

  it('reads a flipped plan as expired, with how long ago', () => {
    const p = describePlanPeriod(
      plan({ status: 'EXPIRED', endDate: day(-3).toISOString() }),
      NOW,
    )
    expect(p).toMatchObject({ state: 'expired', daysLeft: 0 })
    expect(p.headline).toBe('Expired 3 days ago')
  })

  it('reads a live plan past its end as expired before the sweep has flipped it', () => {
    const p = describePlanPeriod(
      plan({ status: 'ACTIVE', endDate: day(-1).toISOString() }),
      NOW,
    )
    expect(p.state).toBe('expired')
    expect(p.headline).toBe('Expired 1 day ago')
  })

  it('expires today when the end is this very moment', () => {
    const p = describePlanPeriod(plan({ endDate: NOW.toISOString() }), NOW)
    expect(p.state).toBe('expired')
    expect(p.headline).toBe('Expired today')
  })

  it('reports elapsed share of the period for the bar, clamped 0..1', () => {
    const half = describePlanPeriod(
      plan({ startDate: day(-10).toISOString(), endDate: day(10).toISOString() }),
      NOW,
    )
    expect(half.elapsed).toBeCloseTo(0.5)
    const done = describePlanPeriod(
      plan({ status: 'EXPIRED', endDate: day(-1).toISOString() }),
      NOW,
    )
    expect(done.elapsed).toBe(1)
    const notStarted = describePlanPeriod(
      plan({ startDate: day(5).toISOString(), endDate: day(35).toISOString() }),
      NOW,
    )
    expect(notStarted.elapsed).toBe(0)
  })

  it('carries the dates for the period line', () => {
    const p = describePlanPeriod(plan(), NOW)
    expect(p.start?.toISOString()).toBe(day(-10).toISOString())
    expect(p.end?.toISOString()).toBe(day(20).toISOString())
  })
})

describe('usersSummarySegments', () => {
  it('shows a dash, never a guessed 0, until loaded', () => {
    const segs = usersSummarySegments(null)
    expect(segs.map(s => s.text)).toEqual([
      '— users',
      '— paid plans running',
      '— ending within 30 days',
      '— expired',
    ])
    expect(segs.every(s => s.value === null)).toBe(true)
  })

  it('counts with singular labels', () => {
    const segs = usersSummarySegments({
      totalUsers: 1,
      paidRunning: 1,
      endingSoon: 1,
      expired: 1,
    })
    expect(segs.map(s => s.text)).toEqual([
      '1 user',
      '1 paid plan running',
      '1 ending within 30 days',
      '1 expired',
    ])
  })
})
