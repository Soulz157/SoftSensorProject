'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { ArrowRight, CalendarClock, CheckCircle2 } from 'lucide-react'
import { useDailySummaries } from '@/hooks/alerts/use-daily-summary'
import { sumKpis, validDate } from '@/lib/daily-summary'
import type { WorkspaceDailySummary } from '@/services/daily-summary'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import {
  DailyKpis,
  DailyStepper,
  DailySummaryTable,
} from '@/components/daily-summary/daily-summary-parts'

const DAILY_TAB = (date: string) => `/alerts?tab=daily&date=${date}`
const WORKSPACE_DAILY = (workspaceId: string, date: string) =>
  `/workspaces/${workspaceId}/alerts?tab=daily&date=${date}`

function WorkspaceSection({
  item,
  date,
}: {
  item: WorkspaceDailySummary
  date: string
}) {
  const { kpi } = item.summary
  return (
    <section
      aria-labelledby={`daily-ws-${item.workspaceId}`}
      className="space-y-2"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-baseline gap-2">
          <h2
            id={`daily-ws-${item.workspaceId}`}
            className="text-sm font-semibold text-foreground"
          >
            {item.workspaceName}
          </h2>
          <span className="text-xs text-muted-foreground">
            {kpi.alerted} of {kpi.watched} models alerted
            {kpi.stillOpen > 0 && (
              <span className="font-medium text-red-600 dark:text-red-400">
                {' '}
                · {kpi.stillOpen} still open
              </span>
            )}
          </span>
        </div>
        <Button asChild variant="ghost" size="sm" className="h-7 gap-1 text-xs">
          <Link href={WORKSPACE_DAILY(item.workspaceId, date)}>
            Open in workspace
            <ArrowRight className="h-3 w-3" aria-hidden="true" />
          </Link>
        </Button>
      </div>
      <DailySummaryTable summary={item.summary} />
    </section>
  )
}

/**
 * The global Alerts page's "Daily summary" tab: the 08:00 snapshot of one day
 * across every workspace the reader can see — the same stepper, KPI cards and
 * table as a workspace's own tab (`components/daily-summary/`). Workspaces
 * with something to say come first, each as its own table; the quiet ones are
 * one "All clear in …" line, so a calm morning stays a short page.
 */
export function GlobalDailySummaryPanel({ date }: { date?: string }) {
  const router = useRouter()
  const { data, loading, error, retry } = useDailySummaries(validDate(date))

  if (loading && !data) {
    return (
      <div
        className="space-y-4"
        aria-busy="true"
        aria-label="Loading daily summary"
      >
        <Skeleton className="h-8 w-56" />
        <Skeleton className="h-20 w-full" />
        <Skeleton className="h-40 w-full" />
      </div>
    )
  }

  if (error && !data) {
    return (
      <Card className="border-border bg-card p-8 text-center">
        <p className="text-sm font-medium text-foreground">
          Couldn’t load the daily summary
        </p>
        <Button variant="outline" size="sm" className="mt-3" onClick={retry}>
          Try again
        </Button>
      </Card>
    )
  }

  if (!data || data.date === null) {
    return (
      <Card className="border-border bg-card p-12 text-center">
        <CalendarClock className="mx-auto mb-4 h-10 w-10 text-muted-foreground" />
        <p className="text-lg font-semibold text-foreground">
          No daily summary yet
        </p>
        <p className="mt-1 text-sm text-muted-foreground">
          One is written each morning for every workspace with a running model.
        </p>
      </Card>
    )
  }

  const day = data.date
  const withAlerts = data.summaries.filter(s => s.summary.rows.length > 0)
  const quiet = data.summaries.filter(s => s.summary.rows.length === 0)

  return (
    <div className="space-y-6">
      {error && (
        <div
          role="alert"
          className="flex items-center justify-between gap-3 rounded-lg border border-border bg-card px-4 py-2 text-sm"
        >
          <span className="text-foreground">
            Couldn’t load that day — showing the last one loaded.
          </span>
          <Button variant="outline" size="sm" onClick={retry}>
            Try again
          </Button>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <DailyStepper
          date={day}
          dates={data.dates}
          hrefFor={DAILY_TAB}
          onPick={picked => router.push(DAILY_TAB(picked))}
        />
        <p className="text-xs text-muted-foreground">
          {data.summaries.length} workspace
          {data.summaries.length === 1 ? '' : 's'} with a summary
        </p>
      </div>

      {data.summaries.length === 0 ? (
        <Card className="border-border bg-card p-12 text-center">
          <p className="text-lg font-semibold text-foreground">
            No summary for this date
          </p>
          <p className="mt-1 text-sm text-muted-foreground">
            Use the arrows or the calendar to go to a day that has one.
          </p>
        </Card>
      ) : (
        <>
          <DailyKpis kpi={sumKpis(data.summaries.map(s => s.summary.kpi))} />

          {withAlerts.map(item => (
            <WorkspaceSection key={item.workspaceId} item={item} date={day} />
          ))}

          {quiet.length > 0 && (
            <Card className="flex items-start gap-3 border-border bg-card p-4">
              <CheckCircle2
                className="mt-0.5 h-5 w-5 shrink-0 text-emerald-500"
                aria-hidden="true"
              />
              <div className="text-sm">
                <p className="font-semibold text-foreground">
                  All clear in {quiet.length} workspace
                  {quiet.length === 1 ? '' : 's'}
                </p>
                <p className="mt-0.5 text-muted-foreground">
                  {quiet.map((q, i) => (
                    <span key={q.workspaceId}>
                      {i > 0 && ', '}
                      <Link
                        href={WORKSPACE_DAILY(q.workspaceId, day)}
                        className="hover:underline"
                      >
                        {q.workspaceName}
                      </Link>
                    </span>
                  ))}
                </p>
              </div>
            </Card>
          )}
        </>
      )}
    </div>
  )
}
