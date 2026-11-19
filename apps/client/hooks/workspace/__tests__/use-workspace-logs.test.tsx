import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, renderHook, waitFor } from '@testing-library/react'
import type { WorkspaceLogPage } from '@/services/workspace-log'

const list = vi.fn()
vi.mock('@/services/workspace-log', () => ({
  workspaceLogService: { list: (...a: unknown[]) => list(...a) },
}))

import { useWorkspaceLogs } from '../use-workspace-logs'

const page = (total = 45): { data: WorkspaceLogPage } => ({
  data: { items: [], total, page: 1, limit: 20, actors: [] },
})

describe('useWorkspaceLogs', () => {
  beforeEach(() => {
    list.mockReset()
    list.mockResolvedValue(page())
  })

  it('loads the first page, 20 at a time', async () => {
    const { result } = renderHook(() => useWorkspaceLogs('ws1'))
    expect(result.current.loading).toBe(true)
    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(list).toHaveBeenCalledWith('ws1', { page: 1, limit: 20 })
    expect(result.current.data?.total).toBe(45)
  })

  it('turning a page asks for it, keeping the filters', async () => {
    const { result } = renderHook(() => useWorkspaceLogs('ws1'))
    await waitFor(() => expect(result.current.loading).toBe(false))
    act(() => result.current.setFilters({ category: 'MEMBERS' }))
    await waitFor(() => expect(result.current.loading).toBe(false))
    act(() => result.current.setPage(2))
    await waitFor(() =>
      expect(list).toHaveBeenLastCalledWith('ws1', {
        page: 2,
        limit: 20,
        category: 'MEMBERS',
      }),
    )
  })

  it('changing a filter goes back to page 1 (a narrower list may not have page 4)', async () => {
    const { result } = renderHook(() => useWorkspaceLogs('ws1'))
    await waitFor(() => expect(result.current.loading).toBe(false))
    act(() => result.current.setPage(3))
    await waitFor(() => expect(result.current.page).toBe(3))
    act(() => result.current.setFilters({ userId: 'u1' }))
    expect(result.current.page).toBe(1)
    await waitFor(() =>
      expect(list).toHaveBeenLastCalledWith('ws1', {
        page: 1,
        limit: 20,
        userId: 'u1',
      }),
    )
  })

  it('the previous page stays on screen while the next loads', async () => {
    const { result } = renderHook(() => useWorkspaceLogs('ws1'))
    await waitFor(() => expect(result.current.loading).toBe(false))
    let resolve: (v: unknown) => void = () => {}
    list.mockReturnValueOnce(new Promise(r => (resolve = r)))
    act(() => result.current.setPage(2))
    expect(result.current.loading).toBe(true)
    expect(result.current.data?.total).toBe(45)
    await act(async () => resolve(page(50)))
    expect(result.current.data?.total).toBe(50)
  })

  it('a failure reports an error, and retry asks again', async () => {
    list.mockRejectedValueOnce(new Error('boom'))
    const { result } = renderHook(() => useWorkspaceLogs('ws1'))
    await waitFor(() => expect(result.current.error).toBe(true))
    act(() => result.current.retry())
    await waitFor(() => expect(result.current.data?.total).toBe(45))
    expect(result.current.error).toBe(false)
  })
})
