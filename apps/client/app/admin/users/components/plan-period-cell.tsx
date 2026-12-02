import { format } from 'date-fns'
import { Clock, Infinity as InfinityIcon, TimerOff } from 'lucide-react'
import { describePlanPeriod } from '@/lib/user-plan-period'
import { cn } from '@/lib/utils'
import type { AdminUserPlan } from '@/types'

/**
 * A user's plan and its period: the plan name, how long is left (or when it
 * ended), the dates, and a thin bar of how much of the period has passed.
 *
 * Plan expiry is not an operating state, so no status colour: the state is the
 * icon and the words. The bar is Signal Blue while the plan runs and a quiet
 * grey once it has ended.
 */
export function PlanPeriodCell({
  plan,
  now,
}: {
  plan: AdminUserPlan | undefined
  now: Date
}) {
  const period = describePlanPeriod(plan, now)

  if (period.state === 'none') {
    return (
      <span className="text-sm text-muted-foreground">
        <span aria-hidden>—</span>
        <span className="sr-only">No plan</span>
      </span>
    )
  }

  const Icon =
    period.state === 'free'
      ? InfinityIcon
      : period.state === 'expired'
        ? TimerOff
        : Clock
  const strong = period.state === 'ending' || period.state === 'expired'

  return (
    <div className="min-w-44 space-y-1.5">
      <div className="flex items-center gap-2">
        <span className="rounded-md bg-muted px-2 py-0.5 text-xs font-medium text-foreground">
          {period.planName}
        </span>
        <span
          className={cn(
            'inline-flex items-center gap-1 text-xs',
            strong ? 'font-medium text-foreground' : 'text-muted-foreground',
          )}
        >
          <Icon aria-hidden className="size-3.5" />
          {period.headline}
        </span>
      </div>

      {period.state !== 'free' && period.start && period.end && (
        <>
          <p className="font-mono text-xs tabular-nums text-muted-foreground">
            {format(period.start, 'd MMM yyyy')}
            <span aria-hidden> → </span>
            <span className="sr-only"> to </span>
            {format(period.end, 'd MMM yyyy')}
          </p>
          <div
            role="presentation"
            className="h-1 w-full overflow-hidden rounded-full bg-muted"
          >
            <div
              className={cn(
                'h-full rounded-full',
                period.state === 'expired'
                  ? 'bg-muted-foreground/40'
                  : 'bg-primary',
              )}
              style={{ width: `${Math.round((period.elapsed ?? 0) * 100)}%` }}
            />
          </div>
        </>
      )}
    </div>
  )
}
