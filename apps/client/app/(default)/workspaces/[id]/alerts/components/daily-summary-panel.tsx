'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { CalendarClock, CheckCircle2, FlaskConical } from 'lucide-react'
import {
  dailySummaryService,
  type SummaryQuery,
} from '@/services/daily-summary'
import { useSummary } from '@/hooks/alerts/use-daily-summary'
import { plantStamp, windowLabel } from '@/lib/daily-summary'
import {
  coverageText,
  hasFilters,
  patchQuery,
  summaryHref,
} from '@/lib/summary-period'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import {
  DailyKpis,
  Pager,
  SummaryTable,
  TrendBars,
} from '@/components/daily-summary/daily-summary-parts'
import { PeriodBar } from '@/components/daily-summary/period-bar'
import { SummaryFilters } from '@/components/daily-summary/summary-filters'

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
 * A workspace's Alerts page, "Summary" tab: the 08:00 snapshots as a
 * calendar Day, Week, Month or Year, filtered by model, status and name.
 * Everything the reader chose lives in the URL (`query`), so a view can be
 * shared or reloaded; a Day is the snapshot as it was written, so a day read
 * next week still says what that morning said.
 */
export function DailySummaryPanel({
  workspaceId,
  query,
}: {
  workspaceId: string
  query: SummaryQuery
}) {
  const router = useRouter()
  const base = `/workspaces/${workspaceId}/alerts`
  const { data, loading, error, retry } = useSummary(workspaceId, query)
  const go = (patch: Partial<SummaryQuery>) =>
    router.push(summaryHref(base, patchQuery(query, patch)))

  const test = (
    <SendTestButton
      workspaceId={workspaceId}
      onSent={sentDate => {
        // Show the day the test wrote; same view → just re-read it.
        if (query.period === 'day' && query.anchor === sentDate) retry()
        else
          router.replace(summaryHref(base, { period: 'day', anchor: sentDate }))
      }}
    />
  )

  if (loading && !data) {
    return (
      <div className="space-y-4" aria-busy="true" aria-label="Loading summary">
        <Skeleton className="h-8 w-80" />
        <Skeleton className="h-20 w-full" />
        <Skeleton className="h-40 w-full" />
      </div>
    )
  }

  if (error && !data) {
    return (
      <Card className="border-border bg-card p-8 text-center">
        <p className="text-sm font-medium text-foreground">
          Couldn’t load the summary
        </p>
        <Button variant="outline" size="sm" className="mt-3" onClick={retry}>
          Try again
        </Button>
      </Card>
    )
  }

  if (!data || data.dates.length === 0) {
    return (
      <Card className="border-border bg-card p-12 text-center">
        <CalendarClock className="mx-auto mb-4 h-10 w-10 text-muted-foreground" />
        <p className="text-lg font-semibold text-foreground">No summary yet</p>
        <p className="mt-1 text-sm text-muted-foreground">
          One is written each morning a model in this workspace is running.
        </p>
        <div className="mt-4 flex justify-center">{test}</div>
      </Card>
    )
  }

  const { range, summary } = data
  const isDay = range.period === 'day'
  const noData = data.coverage.daysWithData === 0 && !summary
  const coverage = isDay ? null : coverageText(data.coverage)
  const filtered = hasFilters(query)
  const stamp = summary
    ? plantStamp(summary.windowEnd)?.split(' ').pop()
    : undefined

  return (
    <div className="space-y-4">
      {/* A failed step keeps the last view on screen: say so, or it reads as
          the one that was asked for. */}
      {error && (
        <div
          role="alert"
          className="flex items-center justify-between gap-3 rounded-lg border border-border bg-card px-4 py-2 text-sm"
        >
          <span className="text-foreground">
            Couldn’t load that view — showing the last one loaded.
          </span>
          <Button variant="outline" size="sm" onClick={retry}>
            Try again
          </Button>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <PeriodBar
          range={range}
          dates={data.dates}
          hrefFor={anchor => summaryHref(base, patchQuery(query, { anchor }))}
          onPeriod={period => go({ period })}
          onAnchor={anchor => go({ anchor })}
        />
        <div className="flex items-center gap-3">
          {isDay && summary && (
            <p className="text-xs text-muted-foreground">
              Covers {windowLabel(summary.windowStart, summary.windowEnd)}{' '}
              (plant time)
            </p>
          )}
          {coverage && (
            <p className="text-xs text-muted-foreground">{coverage}</p>
          )}
          {test}
        </div>
      </div>

      {noData ? (
        <Card className="border-border bg-card p-12 text-center">
          <p className="text-lg font-semibold text-foreground">
            No summary for this {range.period}
          </p>
          <p className="mt-1 text-sm text-muted-foreground">
            Use the arrows or the picker to go to one that has data.
          </p>
        </Card>
      ) : (
        <>
          <DailyKpis kpi={data.kpi} />
          {!isDay && (
            <TrendBars
              buckets={data.chart}
              label={
                range.period === 'year'
                  ? 'Models alerting per month'
                  : 'Models alerting per day'
              }
            />
          )}

          <SummaryFilters
            query={query}
            onChange={go}
            pick={{ label: 'Models', field: 'modelIds', options: data.models }}
          />

          {data.totalRows === 0 ? (
            <Card className="border-border bg-card p-12 text-center">
              <CheckCircle2 className="mx-auto mb-4 h-12 w-12 text-emerald-500" />
              <p className="text-lg font-semibold text-foreground">
                {filtered ? 'Nothing matches these filters' : 'All clear'}
              </p>
              <p className="mt-1 text-sm text-muted-foreground">
                {filtered
                  ? 'Clear a filter to see more models.'
                  : `No model alerted in this ${range.period}.`}
              </p>
            </Card>
          ) : (
            <>
              <SummaryTable
                rows={data.rows}
                period={range.period}
                legend={data.legend}
                stamp={stamp}
                trendLabels={data.chart.map(b => b.label)}
              />
              <Pager
                page={data.page}
                total={data.totalRows}
                limit={data.limit}
                noun="models"
                hrefFor={page => summaryHref(base, { ...query, page })}
              />
            </>
          )}
        </>
      )}
    </div>
  )
}
