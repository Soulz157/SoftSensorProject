'use client'

import { useCallback, useState } from 'react'
import { useSettledRequest } from '@/hooks/alerts/use-settled-request'
import {
  workspaceLogService,
  type LogCategory,
  type WorkspaceLogPage,
} from '@/services/workspace-log'
import { LOG_PAGE_SIZE } from '@/lib/workspace-log'

export interface LogFilters {
  userId?: string
  category?: LogCategory
  /** Plant-local days, YYYY-MM-DD, inclusive. */
  from?: string
  to?: string
}

/**
 * One workspace's Activity log, a page at a time, under the chosen filters.
 * Changing a filter goes back to page 1 (page 4 of a narrower list may not
 * exist). Reads through `useSettledRequest`, so a slow answer for an old
 * filter can never overwrite the current one, and the page you were on stays
 * on screen while the next loads.
 */
export function useWorkspaceLogs(workspaceId: string) {
  const [filters, setFiltersState] = useState<LogFilters>({})
  const [page, setPage] = useState(1)

  const setFilters = useCallback((next: LogFilters) => {
    setFiltersState(next)
    setPage(1)
  }, [])

  const key = [
    workspaceId,
    page,
    filters.userId ?? '',
    filters.category ?? '',
    filters.from ?? '',
    filters.to ?? '',
  ].join('|')

  const { data, loading, error, retry } = useSettledRequest<WorkspaceLogPage>(
    key,
    () =>
      workspaceLogService
        .list(workspaceId, { page, limit: LOG_PAGE_SIZE, ...filters })
        .then(res => res.data),
  )

  return { data, loading, error, retry, filters, setFilters, page, setPage }
}
