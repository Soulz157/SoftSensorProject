'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { ArrowRight, CalendarClock, CheckCircle2 } from 'lucide-react'
import { useGlobalSummary } from '@/hooks/alerts/use-daily-summary'
import { plantStamp } from '@/lib/daily-summary'
import {
  coverageText,
  hasFilters,
  patchQuery,
  summaryHref,
} from '@/lib/summary-period'
import type {
  GlobalSummaryResponse,
  SummaryQuery,
  WorkspaceSummarySection,
} from '@/services/daily-summary'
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

const BASE = '/alerts'

/** The same view (period, anchor, status, search, order) on a workspace's
 *  own Summary tab — the workspace pick does not carry over. */
const workspaceHref = (workspaceId: string, query: SummaryQuery) =>
  summaryHref(`/workspaces/${workspaceId}/alerts`, {
    ...query,
    page: 1,
    workspaceIds: [],
    modelIds: [],
  })

function WorkspaceSection({
  item,
  query,
  data,
}: {
  item: WorkspaceSummarySection
  query: SummaryQuery
  data: GlobalSummaryResponse
}) {
  const { kpi } = item
  // A Day's status column names the snapshot time, from that day's own
  // snapshot for this workspace.
  const snap = data.summaries.find(s => s.workspaceId === item.workspaceId)
  const stamp = snap
    ? plantStamp(snap.summary.windowEnd)?.split(' ').pop()
    : undefined
  return (
    <section
      aria-labelledby={`summary-ws-${item.workspaceId}`}
      className="space-y-2"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-baseline gap-2">
          <h2
            id={`summary-ws-${item.workspaceId}`}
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
          <Link href={workspaceHref(item.workspaceId, query)}>
            Open in workspace
            <ArrowRight className="h-3 w-3" aria-hidden="true" />
          </Link>
        </Button>
      </div>
      <SummaryTable
        rows={item.rows}
        period={data.range.period}
        legend={snap?.summary.legend ?? null}
        stamp={stamp}
        trendLabels={data.chart.map(b => b.label)}
      />
      {item.moreRows > 0 && (
        <p className="text-xs text-muted-foreground">
          {item.moreRows} more model{item.moreRows === 1 ? '' : 's'} —{' '}
          <Link
            href={workspaceHref(item.workspaceId, query)}
            className="font-medium text-foreground hover:underline"
          >
            open in workspace
          </Link>
        </p>
      )}
    </section>
  )
}

/**
 * The global Alerts page's "Summary" tab: the 08:00 snapshots of every
 * workspace the reader can see, as a calendar Day, Week, Month or Year — the
 * same period bar, filters, cards and table as a workspace's own tab
 * (`components/daily-summary/`). Workspaces with something to say come
 * first, ten to a page, each with its first ten models; the quiet ones are
 * one "All clear in …" line, so a calm period stays a short page.
 */
export function GlobalDailySummaryPanel({ query }: { query: SummaryQuery }) {
  const router = useRouter()
  const { data, loading, error, retry } = useGlobalSummary(query)
  const go = (patch: Partial<SummaryQuery>) =>
    router.push(summaryHref(BASE, patchQuery(query, patch)))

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

  // Nothing yet anywhere (and no workspace filter hiding it).
  if (!data || (data.dates.length === 0 && query.workspaceIds.length === 0)) {
    return (
      <Card className="border-border bg-card p-12 text-center">
        <CalendarClock className="mx-auto mb-4 h-10 w-10 text-muted-foreground" />
        <p className="text-lg font-semibold text-foreground">No summary yet</p>
        <p className="mt-1 text-sm text-muted-foreground">
          One is written each morning for every workspace with a running model.
        </p>
      </Card>
    )
  }

  const { range } = data
  const isDay = range.period === 'day'
  const coverage = isDay ? null : coverageText(data.coverage)
  const noData = data.coverage.daysWithData === 0
  const filtered = hasFilters(query)
  const withData = data.totalWorkspaces + data.quiet.length

  return (
    <div className="space-y-6">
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
          hrefFor={anchor => summaryHref(BASE, patchQuery(query, { anchor }))}
          onPeriod={period => go({ period })}
          onAnchor={anchor => go({ anchor })}
        />
        <p className="text-xs text-muted-foreground">
          {coverage ? `${coverage} · ` : ''}
          {withData} workspace{withData === 1 ? '' : 's'} with a summary
        </p>
      </div>

      <SummaryFilters
        query={query}
        onChange={go}
        pick={{
          label: 'Workspaces',
          field: 'workspaceIds',
          options: data.workspaceOptions,
        }}
      />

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

          {data.workspaces.length === 0 && filtered && (
            <Card className="border-border bg-card p-8 text-center">
              <p className="text-sm font-semibold text-foreground">
                Nothing matches these filters
              </p>
              <p className="mt-1 text-sm text-muted-foreground">
                Clear a filter to see more workspaces.
              </p>
            </Card>
          )}

          {data.workspaces.map(item => (
            <WorkspaceSection
              key={item.workspaceId}
              item={item}
              query={query}
              data={data}
            />
          ))}

          <Pager
            page={data.page}
            total={data.totalWorkspaces}
            limit={data.limit}
            noun="workspaces"
            hrefFor={page => summaryHref(BASE, { ...query, page })}
          />

          {data.quiet.length > 0 && (
            <Card className="flex items-start gap-3 border-border bg-card p-4">
              <CheckCircle2
                className="mt-0.5 h-5 w-5 shrink-0 text-emerald-500"
                aria-hidden="true"
              />
              <div className="text-sm">
                <p className="font-semibold text-foreground">
                  All clear in {data.quiet.length} workspace
                  {data.quiet.length === 1 ? '' : 's'}
                </p>
                <p className="mt-0.5 text-muted-foreground">
                  {data.quiet.map((q, i) => (
                    <span key={q.workspaceId}>
                      {i > 0 && ', '}
                      <Link
                        href={workspaceHref(q.workspaceId, query)}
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
