'use client'

import { useState } from 'react'
import Link from 'next/link'
import {
  ArrowRight,
  CalendarIcon,
  ChevronLeft,
  ChevronRight,
} from 'lucide-react'
import {
  NOW_CLASS,
  NOW_LABEL,
  WORST_LABEL,
  bandClass,
  dateToLocalDate,
  dayLabel,
  localDateToDate,
  neighbourDates,
  plantStamp,
} from '@/lib/daily-summary'
import type { DailySummary } from '@/services/daily-summary'
import { Button } from '@/components/ui/button'
import { Calendar } from '@/components/ui/calendar'
import { Card } from '@/components/ui/card'
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover'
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
 * The pieces of the Daily summary both Alerts pages draw — the workspace tab
 * (`workspaces/[id]/alerts`) and the global one (`/alerts`) — so the two can
 * never word, colour or step through a day differently.
 */

/** ‹ day › with a Calendar on the day itself. Only days in `dates` (the ones
 *  that have a summary) can be picked, so every pick lands somewhere. */
export function DailyStepper({
  date,
  dates,
  hrefFor,
  onPick,
}: {
  date: string
  dates: string[]
  /** The URL of another day (the arrows are links: shareable, reloadable). */
  hrefFor: (date: string) => string
  onPick: (date: string) => void
}) {
  const [open, setOpen] = useState(false)
  const withSummary = new Set(dates)
  const selected = localDateToDate(date)
  const { older, newer } = neighbourDates(dates, date)
  const arrow = (
    target: string | null,
    label: string,
    icon: React.ReactNode,
  ) =>
    target ? (
      <Button asChild variant="outline" size="icon" className="h-8 w-8">
        <Link href={hrefFor(target)} aria-label={label}>
          {icon}
        </Link>
      </Button>
    ) : (
      <Button
        variant="outline"
        size="icon"
        className="h-8 w-8"
        disabled
        aria-label={label}
      >
        {icon}
      </Button>
    )
  return (
    <div className="flex items-center gap-2">
      {arrow(older, 'Previous day', <ChevronLeft className="h-4 w-4" />)}
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button
            variant="outline"
            className="h-8 min-w-36 gap-2 px-3 text-sm font-semibold"
            aria-label={`Pick a day, now ${dayLabel(date)}`}
          >
            <CalendarIcon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            {dayLabel(date)}
          </Button>
        </PopoverTrigger>
        <PopoverContent className="w-auto p-0" align="start">
          <Calendar
            mode="single"
            selected={selected}
            defaultMonth={selected}
            // Only days that have a summary: every pick lands somewhere.
            disabled={day => !withSummary.has(dateToLocalDate(day))}
            onSelect={day => {
              if (!day) return
              setOpen(false)
              onPick(dateToLocalDate(day))
            }}
          />
        </PopoverContent>
      </Popover>
      {arrow(newer, 'Next day', <ChevronRight className="h-4 w-4" />)}
    </div>
  )
}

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

export function DailySummaryTable({ summary }: { summary: DailySummary }) {
  // The snapshot's own time: the sweep's first tick after a restart can land
  // well after 08:00, so the column must not claim a time it was not.
  const stamp =
    plantStamp(summary.windowEnd)?.split(' ').pop() ?? 'summary time'
  return (
    <Card className="overflow-hidden border-border bg-card">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Model</TableHead>
            <TableHead>Worst</TableHead>
            <TableHead className="text-right">Alerts</TableHead>
            <TableHead>{`At ${stamp}`}</TableHead>
            <TableHead>Reason</TableHead>
            <TableHead>Last alert</TableHead>
            <TableHead>Worst input</TableHead>
            <TableHead className="text-right">Out of range</TableHead>
            <TableHead className="text-right">SD ratio</TableHead>
            <TableHead className="w-12" />
          </TableRow>
        </TableHeader>
        <TableBody>
          {summary.rows.map(row => (
            <TableRow key={row.modelId}>
              <TableCell className="font-semibold text-foreground">
                {row.model}
              </TableCell>
              <TableCell>{WORST_LABEL[row.worst]}</TableCell>
              <TableCell className="text-right tabular-nums">
                {row.alerts}
              </TableCell>
              <TableCell>
                {row.now ? (
                  <span
                    className={cn(
                      'inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium',
                      NOW_CLASS[row.now],
                    )}
                  >
                    {NOW_LABEL[row.now]}
                  </span>
                ) : (
                  <span className="text-muted-foreground">—</span>
                )}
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
                  text={row.sdRatio === null ? null : row.sdRatio.toFixed(2)}
                  band={row.sdBand}
                />
              </TableCell>
              <TableCell>
                <Button asChild variant="ghost" size="icon" className="h-8 w-8">
                  <Link
                    href={`/models/${row.modelId}`}
                    aria-label={`Open ${row.model}`}
                  >
                    <ArrowRight className="h-4 w-4" />
                  </Link>
                </Button>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      <p className="border-t border-border px-4 py-2 text-xs text-muted-foreground">
        Out of range: warning from {summary.legend.outOfRangeWarnPct}%, critical
        from {summary.legend.outOfRangeCriticalPct}%. “At {stamp}” is the status
        when this summary was written, not now.
      </p>
    </Card>
  )
}
