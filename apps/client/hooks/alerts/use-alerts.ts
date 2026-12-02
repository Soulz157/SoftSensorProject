'use client'
import { useCallback, useMemo } from 'react'
import { useWorkspaces } from '@/hooks/workspace/use-workspaces'
import { useModelHierarchy } from '@/hooks/model/use-model-hierarchy'
import { useAllModels } from '@/hooks/use-all-models'
import { buildAlerts, type AlertRow } from '@/lib/alerts'
import type { SearchSources } from '@/lib/global-search'
import { useDataSourceHealth } from '@/hooks/use-data-source-health'

export interface UseAlertsResult {
  alerts: AlertRow[]
  /** The data already loaded for the alerts — reused by the navbar's global
   *  search so it doesn't fan out a second set of requests. */
  searchSources: SearchSources
  loading: boolean
  isFetching: boolean
  error: string | null
  refetch: () => void
}

export function useAlerts(): UseAlertsResult {
  const { workspaces, loading: wsLoading } = useWorkspaces()
  const {
    plantsByWorkspaceId,
    equipmentListByWorkspaceId,
    loading: hierarchyLoading,
    isFetching: hierarchyFetching,
    error: hierarchyError,
    refetch: refetchHierarchy,
  } = useModelHierarchy()
  const {
    models,
    loading: modelsLoading,
    isFetching: modelsFetching,
    error: modelsError,
    refetch: refetchModels,
  } = useAllModels()

  // Not part of `loading`: sources are one cheap read and arrive on their
  // own; the page must not wait on them, nor flash empty if they fail.
  const dataSources = useDataSourceHealth()

  const alerts = useMemo(
    () =>
      buildAlerts({
        workspaces,
        equipmentListByWorkspaceId,
        plantsByWorkspaceId,
        models: models ?? [],
        dataSources: dataSources ?? [],
      }),
    [
      workspaces,
      equipmentListByWorkspaceId,
      plantsByWorkspaceId,
      models,
      dataSources,
    ],
  )

  const searchSources = useMemo<SearchSources>(
    () => ({
      workspaces,
      plantsByWorkspaceId,
      equipmentListByWorkspaceId,
      models: models ?? [],
    }),
    [workspaces, plantsByWorkspaceId, equipmentListByWorkspaceId, models],
  )

  const refetch = useCallback(() => {
    refetchHierarchy()
    refetchModels()
  }, [refetchHierarchy, refetchModels])

  return {
    alerts,
    searchSources,
    loading: wsLoading || hierarchyLoading || modelsLoading,
    isFetching: hierarchyFetching || modelsFetching,
    error: hierarchyError ?? modelsError,
    refetch,
  }
}
