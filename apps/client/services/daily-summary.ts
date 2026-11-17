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

export interface DailySummaryResponse {
  /** Every day that has a summary, newest first (what the stepper walks). */
  dates: string[]
  /** The day `summary` is for; null when the workspace has none yet. */
  date: string | null
  /** Null when that day has no snapshot. */
  summary: DailySummary | null
}

/** One workspace's summary for the day, on the global Alerts page. */
export interface WorkspaceDailySummary {
  workspaceId: string
  workspaceName: string
  summary: DailySummary
}

export interface DailySummaryListResponse {
  /** Every day ANY of the reader's workspaces has a summary, newest first. */
  dates: string[]
  date: string | null
  /** That day's, one per workspace that has one; still-open first. */
  summaries: WorkspaceDailySummary[]
}

export const dailySummaryService = {
  /** The global Alerts page: one day across every workspace the reader sees. */
  list: (date?: string): Promise<{ data: DailySummaryListResponse }> =>
    fetchClient(
      `/api/v1/authorized/daily-summary${
        date ? `?date=${encodeURIComponent(date)}` : ''
      }`,
      { method: 'GET' },
    ),

  get: (
    workspaceId: string,
    date?: string,
  ): Promise<{ data: DailySummaryResponse }> =>
    fetchClient(
      `/api/v1/authorized/workspaces/${encodeURIComponent(workspaceId)}/daily-summary${
        date ? `?date=${encodeURIComponent(date)}` : ''
      }`,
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
