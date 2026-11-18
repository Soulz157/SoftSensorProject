import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, renderHook, waitFor } from '@testing-library/react'
import type {
  SummaryQuery,
  WorkspaceSummaryResponse,
} from '@/services/daily-summary'

const summary = vi.fn()
const summaries = vi.fn()
vi.mock('@/services/daily-summary', async importOriginal => ({
  ...(await importOriginal<typeof import('@/services/daily-summary')>()),
  dailySummaryService: {
    summary: (...a: unknown[]) => summary(...a),
    summaries: (...a: unknown[]) => summaries(...a),
  },
}))

import { useGlobalSummary, useSummary } from '../use-daily-summary'

const q = (over: Partial<SummaryQuery> = {}): SummaryQuery => ({
  period: 'day',
  status: 'all',
  sort: 'open',
  page: 1,
  modelIds: [],
  workspaceIds: [],
  ...over,
})
const answer = (from: string) =>
  ({
    data: { range: { from } } as unknown as WorkspaceSummaryResponse,
  }) as { data: WorkspaceSummaryResponse }

describe('useSummary', () => {
  beforeEach(() => {
    summary.mockReset()
    summaries.mockReset()
  })

  it('loads, then settles on the answer', async () => {
    summary.mockResolvedValue(answer('2026-11-11'))
    const { result } = renderHook(() => useSummary('ws1', q()))
    expect(result.current.loading).toBe(true)
    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(result.current.data?.range.from).toBe('2026-11-11')
    expect(summary).toHaveBeenCalledWith('ws1', q())
  })

  it('a new period or filter reloads, keeping the old view on screen meanwhile', async () => {
    summary.mockResolvedValueOnce(answer('2026-11-11'))
    const { result, rerender } = renderHook(
      ({ query }: { query: SummaryQuery }) => useSummary('ws1', query),
      { initialProps: { query: q() } },
    )
    await waitFor(() => expect(result.current.loading).toBe(false))

    let resolve: (v: { data: WorkspaceSummaryResponse }) => void = () => {}
    summary.mockReturnValueOnce(new Promise(r => (resolve = r)))
    rerender({ query: q({ period: 'month', modelIds: ['m1'] }) })
    expect(result.current.loading).toBe(true)
    expect(result.current.data?.range.from).toBe('2026-11-11')

    await act(async () => resolve(answer('2026-11-01')))
    expect(result.current.data?.range.from).toBe('2026-11-01')
  })

  it('a slow answer for an older view never overwrites the newer one', async () => {
    let resolveOld: (v: { data: WorkspaceSummaryResponse }) => void = () => {}
    summary.mockReturnValueOnce(new Promise(r => (resolveOld = r)))
    const { result, rerender } = renderHook(
      ({ query }: { query: SummaryQuery }) => useSummary('ws1', query),
      { initialProps: { query: q({ anchor: '2026-11-10' }) } },
    )
    summary.mockResolvedValueOnce(answer('2026-11-11'))
    rerender({ query: q({ anchor: '2026-11-11' }) })
    await waitFor(() =>
      expect(result.current.data?.range.from).toBe('2026-11-11'),
    )
    await act(async () => resolveOld(answer('2026-11-10')))
    expect(result.current.data?.range.from).toBe('2026-11-11')
  })

  it('a failure reports an error, and retry asks again', async () => {
    summary.mockRejectedValueOnce(new Error('boom'))
    const { result } = renderHook(() => useSummary('ws1', q()))
    await waitFor(() => expect(result.current.error).toBe(true))
    summary.mockResolvedValueOnce(answer('2026-11-11'))
    act(() => result.current.retry())
    await waitFor(() =>
      expect(result.current.data?.range.from).toBe('2026-11-11'),
    )
    expect(summary).toHaveBeenCalledTimes(2)
  })
})

describe('useGlobalSummary', () => {
  it('asks the global endpoint with the query', async () => {
    summaries.mockResolvedValue(answer('2026-11-16'))
    const query = q({ period: 'week', workspaceIds: ['w1'] })
    const { result } = renderHook(() => useGlobalSummary(query))
    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(summaries).toHaveBeenCalledWith(query)
  })
})
