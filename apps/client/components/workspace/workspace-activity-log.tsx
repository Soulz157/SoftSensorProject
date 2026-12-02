'use client'

import { useState } from 'react'
import {
  CalendarIcon,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  History,
  X,
} from 'lucide-react'
import {
  useWorkspaceLogs,
  type LogFilters,
} from '@/hooks/workspace/use-workspace-logs'
import {
  dateToLocalDate,
  dayLabel,
  localDateToDate,
  plantStamp,
} from '@/lib/daily-summary'
import {
  LOG_CATEGORY_LABEL,
  LOG_CATEGORY_OPTIONS,
  LOG_PAGE_SIZE,
  detailLines,
  pageCount,
} from '@/lib/workspace-log'
import type { WorkspaceLogEntry } from '@/services/workspace-log'
import { Button } from '@/components/ui/button'
import { Calendar } from '@/components/ui/calendar'
import { Card } from '@/components/ui/card'
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover'
import { Skeleton } from '@/components/ui/skeleton'
import { cn } from '@/lib/utils'

function DateRange({
  from,
  to,
  onChange,
}: {
  from?: string
  to?: string
  onChange: (from?: string, to?: string) => void
}) {
  const [open, setOpen] = useState(false)
  const label =
    from || to
      ? `${from ? dayLabel(from) : '…'} – ${to ? dayLabel(to) : '…'}`
      : 'Any date'
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className={cn('h-8 gap-2', !from && !to && 'text-muted-foreground')}
          aria-label={`Date range: ${label}`}
        >
          <CalendarIcon className="h-3.5 w-3.5" aria-hidden="true" />
          {label}
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-auto p-0" align="start">
        <Calendar
          mode="range"
          selected={{
            from: from ? localDateToDate(from) : undefined,
            to: to ? localDateToDate(to) : undefined,
          }}
          onSelect={range =>
            onChange(
              range?.from ? dateToLocalDate(range.from) : undefined,
              range?.to ? dateToLocalDate(range.to) : undefined,
            )
          }
        />
      </PopoverContent>
    </Popover>
  )
}

function LogRow({ entry }: { entry: WorkspaceLogEntry }) {
  const [open, setOpen] = useState(false)
  const lines = detailLines(entry)
  const when = plantStamp(entry.createdAt)
  return (
    <li className="border-b border-border/60 last:border-b-0">
      <div className="flex items-start gap-3 px-4 py-3">
        <span className="mt-0.5 shrink-0 rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
          {LOG_CATEGORY_LABEL[entry.category] ?? entry.category}
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-sm text-foreground">{entry.sentence}</p>
          {open && lines.length > 0 && (
            <dl className="mt-2 space-y-1 rounded-md bg-muted/40 px-3 py-2 text-xs">
              {lines.map((l, i) => (
                <div key={`${l.label}-${i}`} className="flex gap-2">
                  <dt className="w-20 shrink-0 text-muted-foreground capitalize">
                    {l.label}
                  </dt>
                  <dd className="min-w-0 text-foreground">
                    {l.text ?? (
                      <>
                        <span className="text-muted-foreground">{l.from}</span>
                        <span aria-hidden="true"> → </span>
                        <span className="sr-only"> to </span>
                        <span className="font-medium">{l.to}</span>
                      </>
                    )}
                  </dd>
                </div>
              ))}
            </dl>
          )}
        </div>
        <time
          dateTime={entry.createdAt}
          title={entry.createdAt}
          className="shrink-0 pt-0.5 text-xs whitespace-nowrap text-muted-foreground"
        >
          {when ?? entry.createdAt}
        </time>
        {lines.length > 0 ? (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="h-6 w-6 shrink-0"
            aria-expanded={open}
            aria-label={open ? 'Hide details' : 'Show details'}
            onClick={() => setOpen(v => !v)}
          >
            <ChevronDown
              className={cn(
                'h-4 w-4 transition-transform',
                open && 'rotate-180',
              )}
            />
          </Button>
        ) : (
          <span className="h-6 w-6 shrink-0" aria-hidden="true" />
        )}
      </div>
    </li>
  )
}

/**
 * Who did what in a workspace, newest first: member changes and role
 * assignments, dataset / model / canvas edits, data source sharing, alerts and
 * notification channels. A trail, not a notification — written in the same
 * transaction as the action, never removed by a user, kept a year. Shown to
 * the workspace's owner and staff, and to admins.
 */
export function WorkspaceActivityLog({ workspaceId }: { workspaceId: string }) {
  const { data, loading, error, retry, filters, setFilters, page, setPage } =
    useWorkspaceLogs(workspaceId)
  const filtered = Boolean(
    filters.userId || filters.category || filters.from || filters.to,
  )
  const set = (patch: Partial<LogFilters>) =>
    setFilters({ ...filters, ...patch })
  const pages = data ? pageCount(data.total, data.limit || LOG_PAGE_SIZE) : 1

  return (
    // `relative` is load-bearing: this card contains `sr-only` elements, which
    // are position: absolute. With no positioned ancestor they anchor to the
    // viewport, sit far down a long page, and — not clipped by the scrolling
    // <main> — stretch the DOCUMENT, so the whole shell scrolls and the sidebar
    // ends mid-content. A positioned card keeps them inside.
    <Card className="relative space-y-0 overflow-hidden border-border bg-card p-0">
      <div className="space-y-3 border-b border-border p-4">
        <div className="flex flex-wrap items-center gap-2">
          <History
            className="h-4 w-4 text-muted-foreground"
            aria-hidden="true"
          />
          <h2 className="text-base font-semibold text-foreground">
            Activity log
          </h2>
          {data && (
            <span className="text-xs text-muted-foreground">
              {data.total} {data.total === 1 ? 'entry' : 'entries'}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <label className="sr-only" htmlFor="log-person">
            Person
          </label>
          <select
            id="log-person"
            value={filters.userId ?? ''}
            onChange={e => set({ userId: e.target.value || undefined })}
            className="h-8 rounded-md border border-input bg-background px-2 text-sm"
          >
            <option value="">Everyone</option>
            {(data?.actors ?? []).map(a => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>

          <DateRange
            from={filters.from}
            to={filters.to}
            onChange={(from, to) => set({ from, to })}
          />

          {filtered && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-8 gap-1 text-muted-foreground"
              onClick={() => setFilters({})}
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
              Clear filters
            </Button>
          )}
        </div>

        <div
          role="group"
          aria-label="Category"
          className="flex flex-wrap gap-1.5"
        >
          {[{ value: undefined, label: 'All' }, ...LOG_CATEGORY_OPTIONS].map(
            o => {
              const active = filters.category === o.value
              return (
                <button
                  key={o.label}
                  type="button"
                  aria-pressed={active}
                  onClick={() => set({ category: o.value })}
                  className={cn(
                    'cursor-pointer rounded-full border px-3 py-1 text-xs font-medium transition-colors',
                    active
                      ? 'border-primary bg-primary text-primary-foreground'
                      : 'border-border text-muted-foreground hover:bg-accent hover:text-foreground',
                  )}
                >
                  {o.label}
                </button>
              )
            },
          )}
        </div>
      </div>

      {loading && !data ? (
        <div
          className="space-y-2 p-4"
          aria-busy="true"
          aria-label="Loading activity log"
        >
          {Array.from({ length: 6 }).map((_, i) => (
            <Skeleton key={i} className="h-10 w-full" />
          ))}
        </div>
      ) : error && !data ? (
        <div className="space-y-3 p-10 text-center">
          <p className="text-sm font-medium text-foreground">
            Couldn’t load the activity log
          </p>
          <Button variant="outline" size="sm" onClick={retry}>
            Try again
          </Button>
        </div>
      ) : !data || data.items.length === 0 ? (
        <div className="space-y-1 p-12 text-center">
          <p className="text-sm font-semibold text-foreground">
            {filtered ? 'No activity matches these filters' : 'No activity yet'}
          </p>
          <p className="text-xs text-muted-foreground">
            {filtered
              ? 'Try a wider date range or another category.'
              : 'Changes people make in this workspace appear here from now on.'}
          </p>
        </div>
      ) : (
        <>
          {error && (
            <div
              role="alert"
              className="flex items-center justify-between gap-3 border-b border-border bg-muted/30 px-4 py-2 text-sm"
            >
              <span>
                Couldn’t load that page — showing the last one loaded.
              </span>
              <Button variant="outline" size="sm" onClick={retry}>
                Try again
              </Button>
            </div>
          )}
          <ul aria-busy={loading}>
            {data.items.map(entry => (
              <LogRow key={entry.id} entry={entry} />
            ))}
          </ul>
          <div className="flex items-center justify-between gap-3 border-t border-border px-4 py-2">
            <p className="text-xs text-muted-foreground">
              Times are plant time. Kept for a year.
            </p>
            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="icon"
                className="h-7 w-7"
                disabled={page <= 1}
                aria-label="Previous page"
                onClick={() => setPage(page - 1)}
              >
                <ChevronLeft className="h-4 w-4" />
              </Button>
              <span className="text-xs tabular-nums text-muted-foreground">
                Page {page} of {pages}
              </span>
              <Button
                type="button"
                variant="outline"
                size="icon"
                className="h-7 w-7"
                disabled={page >= pages}
                aria-label="Next page"
                onClick={() => setPage(page + 1)}
              >
                <ChevronRight className="h-4 w-4" />
              </Button>
            </div>
          </div>
        </>
      )}
    </Card>
  )
}
