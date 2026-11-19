import type {
  SummaryPeriod,
  SummaryQuery,
  SummarySort,
  SummaryStatus,
} from '@/services/daily-summary'

/**
 * The Summary tab's URL ⇄ query mapping, labels and small geometry. The
 * period maths itself is the server's (apps/backend/src/lib/summary-period.ts);
 * the client only carries an anchor date and draws what comes back.
 */

export const SUMMARY_PERIOD_OPTIONS: { value: SummaryPeriod; label: string }[] =
  [
    { value: 'day', label: 'Day' },
    { value: 'week', label: 'Week' },
    { value: 'month', label: 'Month' },
    { value: 'year', label: 'Year' },
  ]

export const SUMMARY_STATUS_OPTIONS: { value: SummaryStatus; label: string }[] =
  [
    { value: 'all', label: 'All' },
    { value: 'open', label: 'Still open' },
    { value: 'recovered', label: 'Recovered' },
    { value: 'critical', label: 'Reached critical' },
  ]

export const SUMMARY_SORT_OPTIONS: { value: SummarySort; label: string }[] = [
  { value: 'open', label: 'Still open first' },
  { value: 'worst', label: 'Worst first' },
  { value: 'alerts', label: 'Most alerts' },
  { value: 'name', label: 'Name' },
]

const PERIODS = new Set<string>(['day', 'week', 'month', 'year'])
const STATUSES = new Set<string>(['all', 'open', 'recovered', 'critical'])
const SORTS = new Set<string>(['open', 'worst', 'alerts', 'name'])
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/

export type SearchParams = Record<string, string | string[] | undefined>

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v)
const ids = (v: string | string[] | undefined) =>
  (one(v) ?? '')
    .split(',')
    .map(s => s.trim())
    .filter(Boolean)

/** Whether the page's `?tab=` asks for the Summary (older links say
 *  `daily`, from before Week / Month / Year existed). */
export function isSummaryTab(tab: string | undefined): boolean {
  return tab === 'summary' || tab === 'daily'
}

/**
 * The URL's parameters as a query, forgiving: anything unknown or malformed
 * falls back to its default rather than failing the page. An older Bell link
 * (`?tab=daily&date=2026-11-11`) opens that Day.
 */
export function parseSummaryParams(params: SearchParams): SummaryQuery {
  const period = one(params.period)
  const anchor = one(params.anchor) ?? one(params.date)
  const status = one(params.status)
  const sort = one(params.sort)
  const page = Number(one(params.page))
  const q = one(params.q)?.trim()
  return {
    period: period && PERIODS.has(period) ? (period as SummaryPeriod) : 'day',
    anchor: anchor && DATE_RE.test(anchor) ? anchor : undefined,
    status: status && STATUSES.has(status) ? (status as SummaryStatus) : 'all',
    q: q ? q.slice(0, 100) : undefined,
    sort: sort && SORTS.has(sort) ? (sort as SummarySort) : 'open',
    page: Number.isInteger(page) && page > 1 ? page : 1,
    modelIds: ids(params.modelIds),
    workspaceIds: ids(params.workspaceIds),
  }
}

/** The page URL for a query (`base` is the page path); defaults left out so
 *  links stay short. Always on the Summary tab. */
export function summaryHref(base: string, q: Partial<SummaryQuery>): string {
  const p = new URLSearchParams({ tab: 'summary' })
  if (q.period && q.period !== 'day') p.set('period', q.period)
  if (q.anchor) p.set('anchor', q.anchor)
  if (q.status && q.status !== 'all') p.set('status', q.status)
  if (q.q) p.set('q', q.q)
  if (q.sort && q.sort !== 'open') p.set('sort', q.sort)
  if (q.page && q.page > 1) p.set('page', String(q.page))
  if (q.modelIds?.length) p.set('modelIds', q.modelIds.join(','))
  if (q.workspaceIds?.length) p.set('workspaceIds', q.workspaceIds.join(','))
  return `${base}?${p.toString()}`
}

/**
 * A change to the query: a new period, anchor or filter starts again on
 * page 1 (page 4 of a narrower list may not exist); turning the page keeps
 * everything else.
 */
export function patchQuery(
  q: SummaryQuery,
  patch: Partial<SummaryQuery>,
): SummaryQuery {
  const onlyPage = Object.keys(patch).every(k => k === 'page')
  return { ...q, ...patch, page: onlyPage ? (patch.page ?? q.page) : 1 }
}

/** Whether any filter is narrowing the rows (period and anchor are not). */
export function hasFilters(q: SummaryQuery): boolean {
  return Boolean(
    q.status !== 'all' ||
    q.q ||
    q.modelIds.length ||
    q.workspaceIds.length ||
    q.sort !== 'open',
  )
}

/** "Data for 12 of 30 days", or null when the period is fully covered (or
 *  has not started). */
export function coverageText(c: {
  daysWithData: number
  days: number
}): string | null {
  if (c.days === 0 || c.daysWithData >= c.days) return null
  return `Data for ${c.daysWithData} of ${c.days} day${c.days === 1 ? '' : 's'}`
}

/** Bar heights 0 … 1 for a sparkline / bar chart, scaled to the tallest. */
export function barHeights(values: readonly number[]): number[] {
  const max = Math.max(0, ...values)
  return values.map(v => (max > 0 ? v / max : 0))
}

/** Pages for `total` items at `limit` each, at least one. */
export function pageCount(total: number, limit: number): number {
  return Math.max(1, Math.ceil(total / Math.max(1, limit)))
}

/** Distinct years in the data (newest first), always including `thisYear` —
 *  the Year picker's choices. */
export function yearsOf(dates: readonly string[], thisYear: number): number[] {
  const years = new Set<number>([thisYear])
  for (const d of dates) years.add(Number(d.slice(0, 4)))
  return [...years].filter(Number.isFinite).sort((a, b) => b - a)
}
