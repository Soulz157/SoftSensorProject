import type { AdminUserPlan, UsersSummary } from '@/types'

const DAY_MS = 24 * 60 * 60 * 1000

/** Mirrors the backend's `FREE_PLAN_NAME` (subscription-expiry.logic.ts): the
 *  FREE plan never expires a user's access, so it has no period to count. */
export const FREE_PLAN_NAME = 'FREE'

/** Mirrors the widest expiry-notice band the backend raises (30 days). A plan
 *  inside it is "ending". */
export const ENDING_SOON_DAYS = 30

export type PlanPeriodState = 'none' | 'free' | 'running' | 'ending' | 'expired'

export interface PlanPeriod {
  state: PlanPeriodState
  planName: string | null
  start: Date | null
  end: Date | null
  /** Whole days left, rounded UP (as the expiry notices do); 0 once ended;
   *  null when there is no period (no plan, or FREE). */
  daysLeft: number | null
  /** How much of the period has passed, 0..1, for the bar; null w/o a period. */
  elapsed: number | null
  /** "23 days left" / "Expired 3 days ago" / "No expiry" / "—". */
  headline: string
}

const plural = (n: number, one: string, many: string) =>
  `${n} ${n === 1 ? one : many}`

/**
 * What a user's plan period says right now. A pure function of the plan the
 * server picked (the current one, or the latest that ended) and `now`.
 *
 * A live plan whose end has passed reads as expired even if the sweep has not
 * flipped its status yet: the sweep runs on a timer, the page must not lag it.
 */
export function describePlanPeriod(
  sub: AdminUserPlan | undefined,
  now: Date,
): PlanPeriod {
  if (!sub) {
    return {
      state: 'none',
      planName: null,
      start: null,
      end: null,
      daysLeft: null,
      elapsed: null,
      headline: '—',
    }
  }

  const start = new Date(sub.startDate)
  const end = new Date(sub.endDate)
  const planName = sub.plan.name

  if (planName === FREE_PLAN_NAME) {
    return {
      state: 'free',
      planName,
      start,
      end,
      daysLeft: null,
      elapsed: null,
      headline: 'No expiry',
    }
  }

  const msLeft = end.getTime() - now.getTime()
  const expired = sub.status === 'EXPIRED' || msLeft <= 0
  const span = end.getTime() - start.getTime()
  const elapsed =
    span > 0
      ? Math.min(1, Math.max(0, (now.getTime() - start.getTime()) / span))
      : 1

  if (expired) {
    const ago = Math.floor(Math.max(0, -msLeft) / DAY_MS)
    return {
      state: 'expired',
      planName,
      start,
      end,
      daysLeft: 0,
      elapsed: 1,
      headline:
        ago === 0
          ? 'Expired today'
          : `Expired ${plural(ago, 'day', 'days')} ago`,
    }
  }

  const daysLeft = Math.ceil(msLeft / DAY_MS)
  return {
    state: daysLeft <= ENDING_SOON_DAYS ? 'ending' : 'running',
    planName,
    start,
    end,
    daysLeft,
    elapsed,
    headline: `${plural(daysLeft, 'day', 'days')} left`,
  }
}

/** One figure in the User Management one-line summary. */
export interface UsersSegment {
  key: 'users' | 'running' | 'ending' | 'expired'
  /** The figure as shown ("12"), or `null` while unknown. */
  value: string | null
  label: string
  /** `${value ?? '—'} ${label}`, what a plain-text reader sees. */
  text: string
}

/** The header line. `null` (not loaded, or failed) reads as "—", never 0. */
export function usersSummarySegments(
  summary: UsersSummary | null,
): UsersSegment[] {
  const seg = (
    key: UsersSegment['key'],
    n: number | null,
    one: string,
    many: string,
  ): UsersSegment => {
    const label = n === 1 ? one : many
    return {
      key,
      value: n === null ? null : String(n),
      label,
      text: `${n === null ? '—' : n} ${label}`,
    }
  }
  return [
    seg('users', summary?.totalUsers ?? null, 'user', 'users'),
    seg(
      'running',
      summary?.paidRunning ?? null,
      'paid plan running',
      'paid plans running',
    ),
    seg(
      'ending',
      summary?.endingSoon ?? null,
      `ending within ${ENDING_SOON_DAYS} days`,
      `ending within ${ENDING_SOON_DAYS} days`,
    ),
    seg('expired', summary?.expired ?? null, 'expired', 'expired'),
  ]
}
