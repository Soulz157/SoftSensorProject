'use client'

import {
  dailySummaryService,
  summaryApiParams,
  type GlobalSummaryResponse,
  type SummaryQuery,
  type WorkspaceSummaryResponse,
} from '@/services/daily-summary'
import { useSettledRequest } from './use-settled-request'

/**
 * One workspace's Summary for a period and filters. Reloads whenever any of
 * them change; see `useSettledRequest` for why a slow answer can never
 * overwrite a newer one (stepping fast through months stays correct).
 */
export function useSummary(workspaceId: string, query: SummaryQuery) {
  return useSettledRequest<WorkspaceSummaryResponse>(
    `${workspaceId}|${summaryApiParams(query)}`,
    () => dailySummaryService.summary(workspaceId, query).then(res => res.data),
  )
}

/** The global Alerts page's Summary: one period across every workspace the
 *  reader sees (or the ones the filter picked). */
export function useGlobalSummary(query: SummaryQuery) {
  return useSettledRequest<GlobalSummaryResponse>(
    `all|${summaryApiParams(query)}`,
    () => dailySummaryService.summaries(query).then(res => res.data),
  )
}
