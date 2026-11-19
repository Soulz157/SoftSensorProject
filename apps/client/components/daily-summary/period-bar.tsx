'use client'

import { useState } from 'react'
import Link from 'next/link'
import { CalendarIcon, ChevronLeft, ChevronRight } from 'lucide-react'
import {
  dateToLocalDate,
  localDateToDate,
  neighbourDates,
} from '@/lib/daily-summary'
import { SUMMARY_PERIOD_OPTIONS, yearsOf } from '@/lib/summary-period'
import type { SummaryPeriod, SummaryRange } from '@/services/daily-summary'
import { Button } from '@/components/ui/button'
import { Calendar } from '@/components/ui/calendar'
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { cn } from '@/lib/utils'

const MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
]
const NOUN: Record<SummaryPeriod, string> = {
  day: 'day',
  week: 'week',
  month: 'month',
  year: 'year',
}

/** Months with at least one day of data, as "YYYY-MM". */
const monthsOf = (dates: readonly string[]) =>
  new Set(dates.map(d => d.slice(0, 7)))

/**
 * Day | Week | Month | Year, then ‹ period › with a picker on the period
 * itself. Calendar periods: a Week is Monday–Sunday, a Month and a Year the
 * calendar ones. The arrows are links (shareable, reloadable). A Day steps
 * between days that have a summary, as before; longer periods step one at a
 * time but never past the data (newest day with a summary, oldest one).
 */
export function PeriodBar({
  range,
  dates,
  hrefFor,
  onPeriod,
  onAnchor,
}: {
  range: SummaryRange
  /** Days with a summary, newest first. */
  dates: string[]
  /** The URL for an anchor in the current period type. */
  hrefFor: (anchor: string) => string
  onPeriod: (period: SummaryPeriod) => void
  onAnchor: (anchor: string) => void
}) {
  const [open, setOpen] = useState(false)
  const newest = dates[0]
  const oldest = dates[dates.length - 1]
  const { period } = range

  let prev: string | null
  let next: string | null
  if (period === 'day') {
    const n = neighbourDates(dates, range.from)
    prev = n.older
    next = n.newer
  } else {
    prev = oldest !== undefined && range.from > oldest ? range.prev : null
    next = newest !== undefined && range.to < newest ? range.next : null
  }

  const pick = (anchor: string) => {
    setOpen(false)
    onAnchor(anchor)
  }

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
    <div className="flex flex-wrap items-center gap-3">
      <ToggleGroup
        type="single"
        value={period}
        onValueChange={v => {
          if (v && v !== period) onPeriod(v as SummaryPeriod)
        }}
        variant="outline"
        size="sm"
        aria-label="Summary period"
      >
        {SUMMARY_PERIOD_OPTIONS.map(o => (
          <ToggleGroupItem
            key={o.value}
            value={o.value}
            className="px-3 text-xs"
          >
            {o.label}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>

      <div className="flex items-center gap-2">
        {arrow(
          prev,
          `Previous ${NOUN[period]}`,
          <ChevronLeft className="h-4 w-4" />,
        )}
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverTrigger asChild>
            <Button
              variant="outline"
              className="h-8 min-w-36 gap-2 px-3 text-sm font-semibold"
              aria-label={`Pick a ${NOUN[period]}, now ${range.label}`}
            >
              <CalendarIcon
                className="h-3.5 w-3.5 shrink-0"
                aria-hidden="true"
              />
              {range.label}
            </Button>
          </PopoverTrigger>
          <PopoverContent className="w-auto p-0" align="start">
            {period === 'day' || period === 'week' ? (
              <DayPicker range={range} dates={dates} onPick={pick} />
            ) : period === 'month' ? (
              <MonthPicker range={range} dates={dates} onPick={pick} />
            ) : (
              <YearPicker range={range} dates={dates} onPick={pick} />
            )}
          </PopoverContent>
        </Popover>
        {arrow(
          next,
          `Next ${NOUN[period]}`,
          <ChevronRight className="h-4 w-4" />,
        )}
      </div>
    </div>
  )
}

/** Day: only days with a summary. Week: any day picks the Monday–Sunday
 *  week around it; the current week is shown selected. */
function DayPicker({
  range,
  dates,
  onPick,
}: {
  range: SummaryRange
  dates: string[]
  onPick: (anchor: string) => void
}) {
  const withSummary = new Set(dates)
  const from = localDateToDate(range.from)
  const to = localDateToDate(range.to)
  const newest = dates[0]
  const oldest = dates[dates.length - 1]
  if (range.period === 'day') {
    return (
      <Calendar
        mode="single"
        selected={from}
        defaultMonth={from}
        weekStartsOn={1}
        disabled={day => !withSummary.has(dateToLocalDate(day))}
        onSelect={day => day && onPick(dateToLocalDate(day))}
      />
    )
  }
  return (
    <Calendar
      mode="range"
      selected={from && to ? { from, to } : undefined}
      defaultMonth={from}
      weekStartsOn={1}
      showWeekNumber
      // A week is offered while any of it can have data.
      disabled={day => {
        const d = dateToLocalDate(day)
        return (
          newest === undefined ||
          oldest === undefined ||
          d > addDaysLocal(newest, 6) ||
          d < addDaysLocal(oldest, -6)
        )
      }}
      // Whatever day is clicked, it is the week around it that is meant.
      onDayClick={day => onPick(dateToLocalDate(day))}
    />
  )
}

function addDaysLocal(localDate: string, n: number): string {
  const d = localDateToDate(localDate)
  if (!d) return localDate
  d.setDate(d.getDate() + n)
  return dateToLocalDate(d)
}

/** Twelve months of a year, with ‹ year ›; months without data are off. */
function MonthPicker({
  range,
  dates,
  onPick,
}: {
  range: SummaryRange
  dates: string[]
  onPick: (anchor: string) => void
}) {
  const shown = Number(range.from.slice(0, 4))
  const [year, setYear] = useState(shown)
  const withData = monthsOf(dates)
  const years = yearsOf(dates, shown)
  const minYear = Math.min(...years)
  const maxYear = Math.max(...years)
  return (
    <div className="w-64 p-3">
      <div className="mb-2 flex items-center justify-between">
        <Button
          variant="ghost"
          size="icon"
          className="h-7 w-7"
          aria-label="Previous year"
          disabled={year <= minYear}
          onClick={() => setYear(y => y - 1)}
        >
          <ChevronLeft className="h-4 w-4" />
        </Button>
        <span className="text-sm font-semibold tabular-nums">{year}</span>
        <Button
          variant="ghost"
          size="icon"
          className="h-7 w-7"
          aria-label="Next year"
          disabled={year >= maxYear}
          onClick={() => setYear(y => y + 1)}
        >
          <ChevronRight className="h-4 w-4" />
        </Button>
      </div>
      <div className="grid grid-cols-3 gap-1">
        {MONTHS.map((m, i) => {
          const key = `${year}-${String(i + 1).padStart(2, '0')}`
          const current = range.from.startsWith(key)
          return (
            <Button
              key={m}
              variant={current ? 'default' : 'ghost'}
              size="sm"
              className="h-8 text-xs"
              disabled={!withData.has(key)}
              aria-pressed={current}
              onClick={() => onPick(`${key}-01`)}
            >
              {m}
            </Button>
          )
        })}
      </div>
    </div>
  )
}

/** The years that have data (and the one shown). */
function YearPicker({
  range,
  dates,
  onPick,
}: {
  range: SummaryRange
  dates: string[]
  onPick: (anchor: string) => void
}) {
  const shown = Number(range.from.slice(0, 4))
  const withData = new Set(dates.map(d => Number(d.slice(0, 4))))
  return (
    <div className="flex w-40 flex-col gap-1 p-2">
      {yearsOf(dates, shown).map(y => (
        <Button
          key={y}
          variant={y === shown ? 'default' : 'ghost'}
          size="sm"
          className={cn('h-8 justify-start text-xs tabular-nums')}
          disabled={!withData.has(y)}
          aria-pressed={y === shown}
          onClick={() => onPick(`${y}-01-01`)}
        >
          {y}
        </Button>
      ))}
    </div>
  )
}
