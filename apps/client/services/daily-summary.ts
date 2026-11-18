import { fetchClient } from '@/lib/fetcher'

/**
 * The in-app Daily Summary: what the 08:00 sweep froze for one workspace.
 * Mirrors `DailySummaryData` in apps/backend/src/lib/notification-daily-
 * summary.ts (the same shape the Teams / e-mail table is built from).
 */
export type DailyWorst = 'alert' | 'frozen' | 'warning'
/** Where the model was at 08:00; null when it had no recorded state. */
export type DailyNow =
  | 'alert'
  | 'warning'
  | 'frozen'
  | 'offline'
  | 'normal'
  | null
export type DailyBand = 'ok' | 'warn' | 'crit'

export interface DailySummaryRow {
  modelId: string
  model: string
  worst: DailyWorst
  alerts: number
  now: DailyNow
  reason: string
  lastAlertAt: string
  worstInput: string | null
  outOfRangePct: number | null
  outOfRangeBand: DailyBand | null
  sdRatio: number | null
  sdBand: DailyBand | null
}

export interface DailySummaryKpi {
  watched: number
  alerted: number
  stillOpen: number
  recovered: number
  reachedCritical: number
}

export interface DailySummary {
  workspaceName: string
  windowStart: string
  windowEnd: string
  kpi: DailySummaryKpi
  rows: DailySummaryRow[]
  legend: { outOfRangeWarnPct: number; outOfRangeCriticalPct: number }
}

/** One workspace's summary for the day, on the global Alerts page. */
export interface WorkspaceDailySummary {
  workspaceId: string
  workspaceName: string
  summary: DailySummary
}

// ── The Summary tab: Day / Week / Month / Year ─────────────────────────

export type SummaryPeriod = 'day' | 'week' | 'month' | 'year'
export type SummaryStatus = 'all' | 'open' | 'recovered' | 'critical'
export type SummarySort = 'open' | 'worst' | 'alerts' | 'name'

/** What the Summary tab asks for — also exactly what its URL carries. */
export interface SummaryQuery {
  period: SummaryPeriod
  /** Any day inside the period (plant-local); omitted = the latest/today. */
  anchor?: string
  status: SummaryStatus
  q?: string
  sort: SummarySort
  page: number
  /** Workspace page: only these models. */
  modelIds: string[]
  /** Global page: only these workspaces. */
  workspaceIds: string[]
}

export interface SummaryRange {
  period: SummaryPeriod
  from: string
  to: string
  label: string
  prev: string
  next: string
  days: number
}

/** One model over the period (a Day is the snapshot's row). */
export interface SummaryRow {
  modelId: string
  model: string
  worst: DailyWorst
  alerts: number
  daysAlerted: number
  /** Its status when it last alerted. */
  lastStatus: DailyNow
  lastAlertAt: string
  reason: string
  worstInput: string | null
  outOfRangePct: number | null
  outOfRangeBand: DailyBand | null
  sdRatio: number | null
  sdBand: DailyBand | null
  /** Alerts per chart bucket (empty for a day). */
  trend: number[]
}

export interface SummaryChartBucket {
  label: string
  from: string
  to: string
  /** Distinct models alerting in the bucket. */
  value: number
}

interface SummaryCommon {
  period: SummaryPeriod
  range: SummaryRange
  /** Days that have data, newest first (the day calendar's choices). */
  dates: string[]
  coverage: { daysWithData: number; days: number }
  kpi: DailySummaryKpi
  chart: SummaryChartBucket[]
  page: number
  limit: number
  /** The day view, as before. */
  date: string | null
}

export interface WorkspaceSummaryResponse extends SummaryCommon {
  rows: SummaryRow[]
  totalRows: number
  /** Every model seen in the period: the model filter's choices. */
  models: { id: string; name: string }[]
  legend: DailySummary['legend'] | null
  summary: DailySummary | null
}

export interface WorkspaceSummarySection {
  workspaceId: string
  workspaceName: string
  kpi: DailySummaryKpi
  rows: SummaryRow[]
  totalRows: number
  /** Rows beyond the ten shown: "Open in workspace". */
  moreRows: number
}

export interface GlobalSummaryResponse extends SummaryCommon {
  workspaces: WorkspaceSummarySection[]
  totalWorkspaces: number
  /** Workspaces with data but no alert in the period. */
  quiet: { workspaceId: string; workspaceName: string }[]
  /** Every workspace the reader can see: the workspace filter's choices. */
  workspaceOptions: { id: string; name: string }[]
  summaries: WorkspaceDailySummary[]
}

/** The query as URL parameters for the API (defaults left out). */
export function summaryApiParams(q: Partial<SummaryQuery>): string {
  const p = new URLSearchParams()
  if (q.period && q.period !== 'day') p.set('period', q.period)
  if (q.period === 'day' && q.anchor) p.set('period', 'day')
  if (q.anchor) p.set('anchor', q.anchor)
  if (q.status && q.status !== 'all') p.set('status', q.status)
  if (q.q) p.set('q', q.q)
  if (q.sort && q.sort !== 'open') p.set('sort', q.sort)
  if (q.page && q.page > 1) p.set('page', String(q.page))
  if (q.modelIds?.length) p.set('modelIds', q.modelIds.join(','))
  if (q.workspaceIds?.length) p.set('workspaceIds', q.workspaceIds.join(','))
  const s = p.toString()
  return s ? `?${s}` : ''
}

export const dailySummaryService = {
  /** The global Alerts page's Summary: one period across every workspace
   *  the reader sees. */
  summaries: (
    q: Partial<SummaryQuery>,
  ): Promise<{ data: GlobalSummaryResponse }> =>
    fetchClient(`/api/v1/authorized/daily-summary${summaryApiParams(q)}`, {
      method: 'GET',
    }),

  /** One workspace's Summary for a period. */
  summary: (
    workspaceId: string,
    q: Partial<SummaryQuery>,
  ): Promise<{ data: WorkspaceSummaryResponse }> =>
    fetchClient(
      `/api/v1/authorized/workspaces/${encodeURIComponent(workspaceId)}/daily-summary${summaryApiParams(q)}`,
      { method: 'GET' },
    ),

  /** "Send test": today's summary from live data, now, plus its bell row. */
  sendTest: (
    workspaceId: string,
  ): Promise<{ data: { date: string; alerted: number } }> =>
    fetchClient(
      `/api/v1/authorized/workspaces/${encodeURIComponent(workspaceId)}/daily-summary/test`,
      { method: 'POST' },
    ),
}
