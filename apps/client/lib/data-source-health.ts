/**
 * Data source health: is a workspace's data flowing? The backend decides the
 * verdict per source (`apps/backend/src/lib/data-source-health.ts`); this
 * file only groups, labels and colours it.
 *
 * A data problem is its own axis, drawn in purple — NOT a fifth
 * `NodeStatus`. Equipment status and data status answer different
 * questions, and when the data cannot be fetched the equipment colours
 * behind it can no longer be trusted, so purple wins on the map.
 */

export type DataSourceHealth =
  | 'CONNECTED'
  | 'CONNECTION_FAILED'
  | 'FETCH_FAILED'
  | 'UNKNOWN'
  /** No running model reads from it, so nothing watches it. */
  | 'NOT_MONITORED'

export interface DataSourceHealthRow {
  id: string
  name: string
  type: string
  workspaceId: string
  health: DataSourceHealth
  checkedAt: string | null
  lastOkAt: string | null
  fetchFailingModels: number
}

export function isDataSourceProblem(health: DataSourceHealth): boolean {
  return health === 'CONNECTION_FAILED' || health === 'FETCH_FAILED'
}

/** The map's purple. Tailwind purple-500 / -700 / -400. */
export const DATA_ISSUE_META = {
  label: 'Data issue',
  color: '#a855f7',
  dot: 'bg-purple-500',
  text: 'text-purple-700 dark:text-purple-400',
} as const

export const DATA_HEALTH_META: Record<
  DataSourceHealth,
  { label: string; dot: string; text: string }
> = {
  CONNECTED: {
    label: 'Connected',
    dot: 'bg-emerald-500',
    text: 'text-emerald-700 dark:text-emerald-400',
  },
  CONNECTION_FAILED: {
    label: 'Connection failed',
    dot: DATA_ISSUE_META.dot,
    text: DATA_ISSUE_META.text,
  },
  FETCH_FAILED: {
    label: 'Cannot fetch data',
    dot: DATA_ISSUE_META.dot,
    text: DATA_ISSUE_META.text,
  },
  UNKNOWN: {
    label: 'Not checked yet',
    dot: 'bg-zinc-400',
    text: 'text-muted-foreground',
  },
  NOT_MONITORED: {
    label: 'Not monitored',
    dot: 'bg-zinc-400',
    text: 'text-muted-foreground',
  },
}

/** Problems first, then the rest; by name inside each group. */
const ORDER: Record<DataSourceHealth, number> = {
  CONNECTION_FAILED: 0,
  FETCH_FAILED: 1,
  UNKNOWN: 2,
  CONNECTED: 3,
  NOT_MONITORED: 4,
}

export function sourcesByWorkspace(
  rows: readonly DataSourceHealthRow[],
): Record<string, DataSourceHealthRow[]> {
  const out: Record<string, DataSourceHealthRow[]> = {}
  for (const r of rows) (out[r.workspaceId] ??= []).push(r)
  for (const list of Object.values(out)) {
    list.sort(
      (a, b) =>
        ORDER[a.health] - ORDER[b.health] || a.name.localeCompare(b.name),
    )
  }
  return out
}

/** One workspace's sources that cannot be reached or read, worst first.
 *  What its Alerts page lists and what its sidebar link counts. */
export function dataSourceProblemsForWorkspace(
  rows: readonly DataSourceHealthRow[],
  workspaceId: string,
): DataSourceHealthRow[] {
  return (sourcesByWorkspace(rows)[workspaceId] ?? []).filter(r =>
    isDataSourceProblem(r.health),
  )
}

/** Workspace id → number of its sources with a problem (only ids with ≥ 1). */
export function dataIssueCountByWorkspace(
  rows: readonly DataSourceHealthRow[],
): Record<string, number> {
  const out: Record<string, number> = {}
  for (const r of rows) {
    if (isDataSourceProblem(r.health)) {
      out[r.workspaceId] = (out[r.workspaceId] ?? 0) + 1
    }
  }
  return out
}

/** The line under a source name in the hover card. */
export function dataSourceDetail(row: DataSourceHealthRow): string | null {
  if (row.health === 'FETCH_FAILED') {
    const n = row.fetchFailingModels
    return `${n} model${n === 1 ? '' : 's'} can't read from it`
  }
  if (row.health === 'NOT_MONITORED') return 'No running model uses it'
  return null
}
