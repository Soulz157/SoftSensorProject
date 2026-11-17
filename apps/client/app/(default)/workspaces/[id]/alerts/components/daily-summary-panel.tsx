'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { CalendarClock, CheckCircle2, FlaskConical } from 'lucide-react'
import { dailySummaryService } from '@/services/daily-summary'
import { useDailySummary } from '@/hooks/alerts/use-daily-summary'
import { validDate, windowLabel } from '@/lib/daily-summary'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import {
  DailyKpis,
  DailyStepper,
  DailySummaryTable,
} from '@/components/daily-summary/daily-summary-parts'

const DAILY_TAB = (workspaceId: string, date: string) =>
  `/workspaces/${workspaceId}/alerts?tab=daily&date=${date}`

/**
 * "Send test": build today's summary from live data now and put its row in
 * the bell, so the whole thing can be seen without waiting for 08:00. It
 * replaces today's snapshot — said in the tooltip — and the bell row is
 * marked "Test". The server decides who may (owner, Staff, admin).
 */
function SendTestButton({
  workspaceId,
  onSent,
}: {
  workspaceId: string
  onSent: (date: string) => void
}) {
  const [busy, setBusy] = useState(false)
  const send = async () => {
    setBusy(true)
    try {
      const res = await dailySummaryService.sendTest(workspaceId)
      toast.success('Test summary sent — it is in the bell now')
      // The bell re-reads its count when the window gains focus.
      window.dispatchEvent(new Event('focus'))
      onSent(res.data.date)
    } catch (err) {
      toast.error(
        err instanceof Error && err.message
          ? err.message
          : 'Couldn’t send the test summary',
      )
    } finally {
      setBusy(false)
    }
  }
  return (
    <Button
      variant="outline"
      size="sm"
      disabled={busy}
      onClick={() => void send()}
      title="Builds today’s summary from live data now and replaces today’s snapshot"
    >
      <FlaskConical className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
      Send test
    </Button>
  )
}

/**
 * The Alerts page's "Daily summary" tab: the 08:00 snapshot for one day, with
 * a stepper over the days that have one. A snapshot on purpose — the status
 * column is the model's state when it was written, so a day read next week
 * still says what that morning said.
 */
export function DailySummaryPanel({
  workspaceId,
  date,
}: {
  workspaceId: string
  date?: string
}) {
  const router = useRouter()
  const { data, loading, error, retry } = useDailySummary(
    workspaceId,
    validDate(date),
  )

  const test = (
    <SendTestButton
      workspaceId={workspaceId}
      onSent={sentDate => {
        // Show the day the test wrote; same URL → just re-read it.
        if (validDate(date) === sentDate) retry()
        else router.replace(DAILY_TAB(workspaceId, sentDate))
      }}
    />
  )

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
          One is written each morning a model in this workspace is running.
        </p>
        <div className="mt-4 flex justify-center">{test}</div>
      </Card>
    )
  }

  const { summary } = data
  return (
    <div className="space-y-4">
      {/* A failed step keeps the last day on screen: say so, or it reads as
          the day that was asked for. */}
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
          hrefFor={d => DAILY_TAB(workspaceId, d)}
          date={data.date}
          dates={data.dates}
          onPick={picked => router.push(DAILY_TAB(workspaceId, picked))}
        />
        <div className="flex items-center gap-3">
          {summary && (
            <p className="text-xs text-muted-foreground">
              Covers {windowLabel(summary.windowStart, summary.windowEnd)}{' '}
              (plant time)
            </p>
          )}
          {test}
        </div>
      </div>

      {!summary ? (
        <Card className="border-border bg-card p-12 text-center">
          <p className="text-lg font-semibold text-foreground">
            No summary for this date
          </p>
          <p className="mt-1 text-sm text-muted-foreground">
            Use the arrows to go to a day that has one.
          </p>
        </Card>
      ) : (
        <>
          <DailyKpis kpi={summary.kpi} />
          {summary.rows.length === 0 ? (
            <Card className="border-border bg-card p-12 text-center">
              <CheckCircle2 className="mx-auto mb-4 h-12 w-12 text-emerald-500" />
              <p className="text-lg font-semibold text-foreground">All clear</p>
              <p className="mt-1 text-sm text-muted-foreground">
                No model alerted in this window.
              </p>
            </Card>
          ) : (
            <DailySummaryTable summary={summary} />
          )}
        </>
      )}
    </div>
  )
}
