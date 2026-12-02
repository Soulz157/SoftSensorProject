'use client'
import { useAtomValue } from 'jotai'
import { workspacesAtom } from '@/store/workspace'
import { useAllModels } from '@/hooks/use-all-models'
import { failedDeploys, monitoringAlerts } from '@/lib/model-status'
import { isDataSourceProblem } from '@/lib/data-source-health'
import { useDataSourceHealth } from '@/hooks/use-data-source-health'

export function useAlertCount(): number {
  const workspaces = useAtomValue(workspacesAtom)
  const { models } = useAllModels()
  // Every equipment row the Alerts page lists: alert, warning and offline
  // nodes. MODEL-SERVE-024-D05 split the server's count three ways; an older
  // server sends only `alarmCount`, which then already covered all three.
  const equipmentCount = workspaces.reduce(
    (sum, ws) =>
      sum +
      (ws.alarmCount ?? 0) +
      (ws.warningCount ?? 0) +
      (ws.offlineCount ?? 0),
    0,
  )
  const failedCount = failedDeploys(models ?? []).length
  // MODEL-SERVE-001-T30. Counted SEPARATELY and then summed, not folded into
  // `failedDeploys`: the two axes mean different things, and since T26 a dead
  // source lands only in this second term. Without it the nav badge undercounts
  // exactly the failure class T26 moved.
  const monitoringCount = monitoringAlerts(models ?? []).length
  // A source that cannot be reached or read is a row on the Alerts page too.
  // Only sources of a workspace the user can list count, as `buildAlerts`
  // drops the rest.
  const dataSources = useDataSourceHealth()
  const workspaceIds = new Set(workspaces.map(w => w.id))
  const dataCount = (dataSources ?? []).filter(
    s => isDataSourceProblem(s.health) && workspaceIds.has(s.workspaceId),
  ).length
  return equipmentCount + failedCount + monitoringCount + dataCount
}
