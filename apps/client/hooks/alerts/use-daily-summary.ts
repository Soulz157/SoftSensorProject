'use client'

import {
  dailySummaryService,
  type DailySummaryListResponse,
  type DailySummaryResponse,
} from '@/services/daily-summary'
import { useSettledRequest } from './use-settled-request'

/**
 * One workspace's in-app Daily Summary for `date` (the latest when omitted).
 * Reloads when the workspace or the date changes; see `useSettledRequest`
 * for why a slow answer can never overwrite a newer one.
 */
export function useDailySummary(workspaceId: string, date?: string) {
  return useSettledRequest<DailySummaryResponse>(
    `${workspaceId}|${date ?? ''}`,
    () => dailySummaryService.get(workspaceId, date).then(res => res.data),
  )
}

/** The global Alerts page: one day across every workspace the reader sees. */
export function useDailySummaries(date?: string) {
  return useSettledRequest<DailySummaryListResponse>(`all|${date ?? ''}`, () =>
    dailySummaryService.list(date).then(res => res.data),
  )
}
