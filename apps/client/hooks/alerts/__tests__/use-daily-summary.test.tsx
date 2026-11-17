import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, renderHook, waitFor } from '@testing-library/react'
import type { DailySummaryResponse } from '@/services/daily-summary'

const get = vi.fn()
vi.mock('@/services/daily-summary', () => ({
  dailySummaryService: { get: (...a: unknown[]) => get(...a) },
}))

import { useDailySummary } from '../use-daily-summary'

const answer = (date: string): { data: DailySummaryResponse } => ({
  data: { dates: ['2026-11-11', '2026-11-10'], date, summary: null },
})

describe('useDailySummary', () => {
  beforeEach(() => get.mockReset())

  it('loads, then settles on the answer', async () => {
    get.mockResolvedValue(answer('2026-11-11'))
    const { result } = renderHook(() => useDailySummary('ws1'))
    expect(result.current.loading).toBe(true)
    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(result.current.data?.date).toBe('2026-11-11')
    expect(get).toHaveBeenCalledWith('ws1', undefined)
  })

  it('stepping to another day reloads, and keeps the old day on screen meanwhile', async () => {
    get.mockResolvedValueOnce(answer('2026-11-11'))
    const { result, rerender } = renderHook(
      ({ date }: { date?: string }) => useDailySummary('ws1', date),
      { initialProps: { date: undefined as string | undefined } },
    )
    await waitFor(() => expect(result.current.loading).toBe(false))

    let resolve: (v: { data: DailySummaryResponse }) => void = () => {}
    get.mockReturnValueOnce(new Promise(r => (resolve = r)))
    rerender({ date: '2026-11-10' })
    expect(result.current.loading).toBe(true)
    expect(result.current.data?.date).toBe('2026-11-11')

    await act(async () => resolve(answer('2026-11-10')))
    expect(result.current.loading).toBe(false)
    expect(result.current.data?.date).toBe('2026-11-10')
    expect(get).toHaveBeenLastCalledWith('ws1', '2026-11-10')
  })

  it('a slow answer for an old day never overwrites the newer one', async () => {
    let resolveOld: (v: { data: DailySummaryResponse }) => void = () => {}
    get.mockReturnValueOnce(new Promise(r => (resolveOld = r)))
    const { result, rerender } = renderHook(
      ({ date }: { date?: string }) => useDailySummary('ws1', date),
      { initialProps: { date: '2026-11-10' as string | undefined } },
    )
    get.mockResolvedValueOnce(answer('2026-11-11'))
    rerender({ date: '2026-11-11' })
    await waitFor(() => expect(result.current.data?.date).toBe('2026-11-11'))

    await act(async () => resolveOld(answer('2026-11-10')))
    expect(result.current.data?.date).toBe('2026-11-11')
  })

  it('a failure reports an error, and retry asks again', async () => {
    get.mockRejectedValueOnce(new Error('boom'))
    const { result } = renderHook(() => useDailySummary('ws1'))
    await waitFor(() => expect(result.current.error).toBe(true))
    expect(result.current.loading).toBe(false)

    get.mockResolvedValueOnce(answer('2026-11-11'))
    act(() => result.current.retry())
    await waitFor(() => expect(result.current.data?.date).toBe('2026-11-11'))
    expect(result.current.error).toBe(false)
    expect(get).toHaveBeenCalledTimes(2)
  })
})
