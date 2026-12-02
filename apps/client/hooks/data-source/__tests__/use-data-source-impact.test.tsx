import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, renderHook, waitFor } from '@testing-library/react'
import type { DataSourceCheck, DataSourceImpact } from '@/services/data-sources'

const impact = vi.fn()
const checkImpact = vi.fn()
const toastError = vi.fn()
vi.mock('@/services/data-sources', () => ({
  dataSourceService: {
    impact: (id: string) => impact(id),
    checkImpact: (id: string) => checkImpact(id),
  },
}))
vi.mock('sonner', () => ({ toast: { error: (m: string) => toastError(m) } }))

import { useDataSourceImpact } from '../use-data-source-impact'

const result = (id: string): { data: DataSourceImpact } => ({
  data: {
    source: { id, name: `Source ${id}`, type: 'aveva' },
    tags: [],
    runningWithoutTags: [],
    hiddenRunningWithoutTags: 0,
    totals: { tags: 0, runningModels: 0, trainedOnModels: 0 },
  },
})
const checked: { data: DataSourceCheck } = {
  data: {
    checkedAt: '2026-11-17T08:00:00Z',
    staleAfterMinutes: 15,
    truncated: false,
    tags: [],
  },
}

describe('useDataSourceImpact', () => {
  beforeEach(() => {
    impact.mockReset()
    checkImpact.mockReset()
    toastError.mockReset()
  })

  it('reads nothing while closed', () => {
    const { result: r } = renderHook(() => useDataSourceImpact(null))
    expect(impact).not.toHaveBeenCalled()
    expect(r.current.loading).toBe(false)
    expect(r.current.impact).toBeNull()
  })

  it('loads when a source is set', async () => {
    impact.mockResolvedValue(result('s1'))
    const { result: r } = renderHook(() => useDataSourceImpact('s1'))
    expect(r.current.loading).toBe(true)
    await waitFor(() => expect(r.current.loading).toBe(false))
    expect(r.current.impact?.source.id).toBe('s1')
    expect(impact).toHaveBeenCalledWith('s1')
  })

  it('a slow answer for the previous source never shows under the new one', async () => {
    let resolveOld: (v: unknown) => void = () => {}
    impact.mockReturnValueOnce(new Promise(r => (resolveOld = r)))
    const { result: r, rerender } = renderHook(
      ({ id }: { id: string }) => useDataSourceImpact(id),
      { initialProps: { id: 's1' } },
    )
    impact.mockResolvedValueOnce(result('s2'))
    rerender({ id: 's2' })
    await waitFor(() => expect(r.current.impact?.source.id).toBe('s2'))
    await act(async () => resolveOld(result('s1')))
    expect(r.current.impact?.source.id).toBe('s2')
  })

  it('a failure reports an error, and retry asks again', async () => {
    impact.mockRejectedValueOnce(new Error('boom'))
    const { result: r } = renderHook(() => useDataSourceImpact('s1'))
    await waitFor(() => expect(r.current.error).toBe(true))
    impact.mockResolvedValueOnce(result('s1'))
    act(() => r.current.retry())
    await waitFor(() => expect(r.current.impact?.source.id).toBe('s1'))
    expect(r.current.error).toBe(false)
  })

  it('runs the live check on demand, and keeps its result', async () => {
    impact.mockResolvedValue(result('s1'))
    checkImpact.mockResolvedValue(checked)
    const { result: r } = renderHook(() => useDataSourceImpact('s1'))
    await waitFor(() => expect(r.current.loading).toBe(false))
    expect(r.current.check).toBeNull()
    await act(async () => r.current.runCheck())
    expect(checkImpact).toHaveBeenCalledWith('s1')
    expect(r.current.check?.checkedAt).toBe('2026-11-17T08:00:00Z')
    expect(r.current.checking).toBe(false)
  })

  it('a refused check says why, with the server’s own words', async () => {
    impact.mockResolvedValue(result('s1'))
    checkImpact.mockRejectedValue(new Error('This source was just checked.'))
    const { result: r } = renderHook(() => useDataSourceImpact('s1'))
    await waitFor(() => expect(r.current.loading).toBe(false))
    await act(async () => r.current.runCheck())
    expect(toastError).toHaveBeenCalledWith('This source was just checked.')
    expect(r.current.check).toBeNull()
  })

  it('another source starts with no check result', async () => {
    impact.mockResolvedValue(result('s1'))
    checkImpact.mockResolvedValue(checked)
    const { result: r, rerender } = renderHook(
      ({ id }: { id: string }) => useDataSourceImpact(id),
      { initialProps: { id: 's1' } },
    )
    await waitFor(() => expect(r.current.loading).toBe(false))
    await act(async () => r.current.runCheck())
    expect(r.current.check).not.toBeNull()
    impact.mockResolvedValue(result('s2'))
    rerender({ id: 's2' })
    expect(r.current.check).toBeNull()
  })
})
