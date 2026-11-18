'use client'

import Link from 'next/link'
import { ArrowRight } from 'lucide-react'
import {
  NOW_CLASS,
  NOW_LABEL,
  WORST_LABEL,
  bandClass,
  plantStamp,
} from '@/lib/daily-summary'
import { barHeights, pageCount } from '@/lib/summary-period'
import type {
  DailyNow,
  DailySummary,
  SummaryChartBucket,
  SummaryPeriod,
  SummaryRow,
} from '@/services/daily-summary'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { cn } from '@/lib/utils'

/**
 * The pieces of the Summary both Alerts pages draw — the workspace tab
 * (`workspaces/[id]/alerts`) and the global one (`/alerts`) — so the two can
 * never word or colour a period differently. The period bar and filters are
 * their own files beside this one.
 */

export function DailyKpis({ kpi }: { kpi: DailySummary['kpi'] }) {
  const tiles: { label: string; value: number; tone?: string }[] = [
    { label: 'Watched', value: kpi.watched },
    { label: 'Alerted', value: kpi.alerted },
    {
      label: 'Still open',
      value: kpi.stillOpen,
      tone: kpi.stillOpen > 0 ? 'text-red-600 dark:text-red-400' : undefined,
    },
    { label: 'Recovered', value: kpi.recovered },
    { label: 'Reached critical', value: kpi.reachedCritical },
  ]
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
      {tiles.map(t => (
        <Card key={t.label} className="border-border bg-card p-4">
          <p className="text-xs text-muted-foreground">{t.label}</p>
          <p className={cn('mt-1 text-2xl font-semibold tabular-nums', t.tone)}>
            {t.value}
          </p>
        </Card>
      ))}
    </div>
  )
}

function Figure({
  text,
  band,
}: {
  text: string | null
  band: Parameters<typeof bandClass>[0]
}) {
  return text === null ? (
    <span className="text-muted-foreground">—</span>
  ) : (
    <span className={cn('tabular-nums', bandClass(band))}>{text}</span>
  )
}

/** A row's status, as a pill (or a dash when there was none). */
function StatusPill({ status }: { status: DailyNow }) {
  return status ? (
    <span
      className={cn(
        'inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium',
        NOW_CLASS[status],
      )}
    >
      {NOW_LABEL[status]}
    </span>
  ) : (
    <span className="text-muted-foreground">—</span>
  )
}

/** Alerts per bucket as tiny bars, for a row's Trend cell. */
export function Sparkline({
  values,
  label,
}: {
  values: number[]
  label: string
}) {
  const heights = barHeights(values)
  return (
    <span
      role="img"
      aria-label={label}
      className="flex h-5 w-24 items-end gap-px"
    >
      {heights.map((h, i) => (
        <span
          key={i}
          className={cn(
            'flex-1 rounded-[1px]',
            h > 0 ? 'bg-foreground/60' : 'bg-border',
          )}
          style={{ height: h > 0 ? `${Math.max(15, h * 100)}%` : '2px' }}
        />
      ))}
    </span>
  )
}

/**
 * The rows of a Summary. A Day keeps the snapshot's own columns (status "At
 * 08:15", reason, input figures). A Week, Month or Year merges days, so it
 * shows what adds up: alerts, the days it alerted on, the status it was last
 * left in, and a Trend across the period.
 */
export function SummaryTable({
  rows,
  period,
  legend,
  stamp,
  trendLabels,
}: {
  rows: SummaryRow[]
  period: SummaryPeriod
  legend: { outOfRangeWarnPct: number; outOfRangeCriticalPct: number } | null
  /** A Day: the snapshot's own time ("08:15"), for the status column. */
  stamp?: string
  /** A period's bucket names, for the Trend's spoken label. */
  trendLabels?: string[]
}) {
  const isDay = period === 'day'
  const at = stamp ?? 'summary time'
  const open = (row: SummaryRow) => (
    <TableCell>
      <Button asChild variant="ghost" size="icon" className="h-8 w-8">
        <Link href={`/models/${row.modelId}`} aria-label={`Open ${row.model}`}>
          <ArrowRight className="h-4 w-4" />
        </Link>
      </Button>
    </TableCell>
  )
  return (
    <Card className="overflow-hidden border-border bg-card">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Model</TableHead>
            <TableHead>Worst</TableHead>
            <TableHead className="text-right">Alerts</TableHead>
            {isDay ? (
              <>
                <TableHead>{`At ${at}`}</TableHead>
                <TableHead>Reason</TableHead>
                <TableHead>Last alert</TableHead>
                <TableHead>Worst input</TableHead>
                <TableHead className="text-right">Out of range</TableHead>
                <TableHead className="text-right">SD ratio</TableHead>
              </>
            ) : (
              <>
                <TableHead className="text-right">Days alerted</TableHead>
                <TableHead>Last status</TableHead>
                <TableHead>Last alert</TableHead>
                <TableHead>Trend</TableHead>
              </>
            )}
            <TableHead className="w-12" />
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map(row => (
            <TableRow key={row.modelId}>
              <TableCell className="font-semibold text-foreground">
                {row.model}
              </TableCell>
              <TableCell>{WORST_LABEL[row.worst]}</TableCell>
              <TableCell className="text-right tabular-nums">
                {row.alerts}
              </TableCell>
              {isDay ? (
                <>
                  <TableCell>
                    <StatusPill status={row.lastStatus} />
                  </TableCell>
                  <TableCell className="max-w-56 truncate text-muted-foreground">
                    {row.reason}
                  </TableCell>
                  <TableCell className="whitespace-nowrap text-muted-foreground">
                    {plantStamp(row.lastAlertAt) ?? '—'}
                  </TableCell>
                  <TableCell className="text-muted-foreground">
                    {row.worstInput ?? '—'}
                  </TableCell>
                  <TableCell className="text-right">
                    <Figure
                      text={
                        row.outOfRangePct === null
                          ? null
                          : `${row.outOfRangePct.toFixed(1)}%`
                      }
                      band={row.outOfRangeBand}
                    />
                  </TableCell>
                  <TableCell className="text-right">
                    <Figure
                      text={
                        row.sdRatio === null ? null : row.sdRatio.toFixed(2)
                      }
                      band={row.sdBand}
                    />
                  </TableCell>
                </>
              ) : (
                <>
                  <TableCell className="text-right tabular-nums">
                    {row.daysAlerted}
                  </TableCell>
                  <TableCell>
                    <StatusPill status={row.lastStatus} />
                  </TableCell>
                  <TableCell className="whitespace-nowrap text-muted-foreground">
                    {plantStamp(row.lastAlertAt) ?? '—'}
                  </TableCell>
                  <TableCell>
                    <Sparkline
                      values={row.trend}
                      label={trendText(row.trend, trendLabels)}
                    />
                  </TableCell>
                </>
              )}
              {open(row)}
            </TableRow>
          ))}
        </TableBody>
      </Table>
      <p className="border-t border-border px-4 py-2 text-xs text-muted-foreground">
        {isDay ? (
          <>
            {legend &&
              `Out of range: warning from ${legend.outOfRangeWarnPct}%, critical from ${legend.outOfRangeCriticalPct}%. `}
            “At {at}” is the status when this summary was written, not now.
          </>
        ) : (
          <>
            Last status is where the model was the last morning it alerted.
            Trend shows its alerts across the period.
          </>
        )}
      </p>
    </Card>
  )
}

/** "Alerts: Mon 16 2, Wed 18 3" — the Trend for a screen reader. */
function trendText(values: number[], labels: string[] | undefined): string {
  const parts = values
    .map((v, i) => (v > 0 ? `${labels?.[i] ?? i + 1} ${v}` : null))
    .filter(Boolean)
  return parts.length ? `Alerts: ${parts.join(', ')}` : 'No alerts'
}

/**
 * Models alerting per day (a Week or Month) or per month (a Year), as bars —
 * how the period went at a glance. Day periods have no chart.
 */
export function TrendBars({
  buckets,
  label,
}: {
  buckets: SummaryChartBucket[]
  label: string
}) {
  if (buckets.length === 0) return null
  const heights = barHeights(buckets.map(b => b.value))
  const max = Math.max(0, ...buckets.map(b => b.value))
  // Every label for 7 or 12 bars; a month's 28–31 every fifth day.
  const every = buckets.length > 12 ? 5 : 1
  return (
    <Card className="border-border bg-card p-4">
      <div className="mb-3 flex items-baseline justify-between gap-2">
        <p className="text-xs font-medium text-foreground">{label}</p>
        <p className="text-xs text-muted-foreground tabular-nums">Peak {max}</p>
      </div>
      <div
        role="img"
        aria-label={`${label}: ${buckets
          .map(b => `${b.label} ${b.value}`)
          .join(', ')}`}
        className="flex h-24 items-end gap-1"
      >
        {buckets.map((b, i) => (
          <div
            key={b.from}
            className="flex h-full min-w-0 flex-1 flex-col justify-end"
            title={`${b.label}: ${b.value}`}
          >
            <div
              className={cn(
                'w-full rounded-t-sm',
                b.value > 0 ? 'bg-primary/70' : 'bg-border',
              )}
              style={{
                height:
                  b.value > 0 ? `${Math.max(4, heights[i]! * 100)}%` : '2px',
              }}
            />
          </div>
        ))}
      </div>
      <div aria-hidden className="mt-1 flex gap-1">
        {buckets.map((b, i) => (
          <span
            key={b.from}
            className="min-w-0 flex-1 truncate text-center font-mono text-[10px] text-muted-foreground"
          >
            {i % every === 0 ? b.label : ''}
          </span>
        ))}
      </div>
    </Card>
  )
}

/** ‹ Page 2 of 5 › as links. Nothing when everything fits on one page. */
export function Pager({
  page,
  total,
  limit,
  hrefFor,
  noun,
}: {
  page: number
  total: number
  limit: number
  hrefFor: (page: number) => string
  noun: string
}) {
  const pages = pageCount(total, limit)
  if (pages <= 1) return null
  const first = (page - 1) * limit + 1
  const last = Math.min(total, page * limit)
  const link = (target: number, text: string, disabled: boolean) =>
    disabled ? (
      <Button variant="outline" size="sm" className="h-8 text-xs" disabled>
        {text}
      </Button>
    ) : (
      <Button asChild variant="outline" size="sm" className="h-8 text-xs">
        <Link href={hrefFor(target)}>{text}</Link>
      </Button>
    )
  return (
    <nav
      aria-label={`${noun} pages`}
      className="flex items-center justify-between gap-3"
    >
      <p className="text-xs text-muted-foreground tabular-nums">
        {first}–{last} of {total} {noun}
      </p>
      <div className="flex items-center gap-2">
        {link(page - 1, 'Previous', page <= 1)}
        <span className="text-xs text-muted-foreground tabular-nums">
          Page {page} of {pages}
        </span>
        {link(page + 1, 'Next', page >= pages)}
      </div>
    </nav>
  )
}
