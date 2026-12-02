import { isAbnormal } from '@/lib/overview-status'

/**
 * Pure rules for the sidebar's Workspaces section and the navbar breadcrumb:
 * which workspace a route belongs to, which workspaces are in alarm, and how
 * many equipment alerts a workspace's Alerts link counts.
 */

/** Routes that carry a workspace id: `/plants/:id`, `/analytics/:id`,
 *  `/workspaces/:id/…`. `/workspaces` alone is the list, not a workspace. */
export function workspaceIdFromPath(pathname: string): string | null {
  const m =
    /^\/(?:plants|analytics)\/([^/?#]+)/.exec(pathname) ??
    /^\/workspaces\/([^/?#]+)\//.exec(`${pathname}/`)
  return m?.[1] ? decodeURIComponent(m[1]) : null
}

export interface WorkspaceAlarmInput {
  id: string
  status?: string
}

/** Red dot rule (MODEL-SERVE-024-D02): equipment in alarm, a model that
 *  makes the workspace abnormal (failed deploy / monitoring ALERT), or a
 *  data source that cannot be reached or read (`dataIssueCountByWorkspace`). */
export function isWorkspaceInAlarm(
  ws: WorkspaceAlarmInput,
  abnormalModelsByWorkspace: Record<string, number>,
  dataIssuesByWorkspace: Record<string, number> = {},
): boolean {
  return (
    isAbnormal(ws.status) ||
    (abnormalModelsByWorkspace[ws.id] ?? 0) > 0 ||
    (dataIssuesByWorkspace[ws.id] ?? 0) > 0
  )
}

/** The "N Alerts" chip on the Workspaces section header. */
export function alertingWorkspaceCount(
  workspaces: readonly WorkspaceAlarmInput[],
  abnormalModelsByWorkspace: Record<string, number>,
  dataIssuesByWorkspace: Record<string, number> = {},
): number {
  return workspaces.filter(w =>
    isWorkspaceInAlarm(w, abnormalModelsByWorkspace, dataIssuesByWorkspace),
  ).length
}

/** Equipment rows a workspace's alerts page lists: alert, warning and
 *  offline nodes. An older server sends only `alarmCount`, which then
 *  already covered all three. */
export function workspaceEquipmentAlertCount(ws: {
  alarmCount?: number
  warningCount?: number
  offlineCount?: number
}): number {
  return (ws.alarmCount ?? 0) + (ws.warningCount ?? 0) + (ws.offlineCount ?? 0)
}

/** The number on a workspace's "Alerts" link: the equipment rows its Alerts
 *  page lists plus the data sources that cannot be reached or read, which
 *  that page now lists too. */
export function workspaceAlertLinkCount(
  ws: { alarmCount?: number; warningCount?: number; offlineCount?: number },
  dataIssues: number,
): number {
  return workspaceEquipmentAlertCount(ws) + dataIssues
}

/** Rows the list shows before it scrolls. */
export const WORKSPACE_ROWS_VISIBLE = 4
