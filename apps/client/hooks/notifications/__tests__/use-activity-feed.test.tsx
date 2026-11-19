import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import type { ActivityItem } from '@/services/activity-feed'

const unreadCount = vi.fn()
const list = vi.fn()
const dismissApi = vi.fn()
const toastError = vi.fn()

vi.mock('@/services/activity-feed', () => ({
  activityFeedService: {
    unreadCount: () => unreadCount(),
    list: (p: unknown) => list(p),
    dismiss: (id: string) => dismissApi(id),
  },
}))
vi.mock('sonner', () => ({
  toast: { error: (...a: unknown[]) => toastError(...a) },
}))

import { useActivityFeed } from '../use-activity-feed'

const item = (id: string, over: Partial<ActivityItem> = {}): ActivityItem => ({
  id,
  kind: 'ADDED_TO_WORKSPACE',
  audience: 'ACCOUNT',
  headline: `headline ${id}`,
  href: null,
  workspaceName: 'Olefins Unit',
  createdAt: `2026-11-16T0${id.length}:00:00.000Z`,
  unread: true,
  ...over,
})

const count = (n: number, pollIntervalMs = 300_000) =>
  unreadCount.mockResolvedValue({ data: { count: n, pollIntervalMs } })
const feed = (items: ActivityItem[]) =>
  list.mockResolvedValue({ data: { items, nextCursor: null } })

async function mount() {
  const hook = renderHook(() => useActivityFeed())
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0)
  })
  return hook
}

describe('useActivityFeed', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    unreadCount.mockReset()
    list.mockReset()
    dismissApi.mockReset().mockResolvedValue({})
    toastError.mockReset()
    count(0)
    feed([])
  })
  afterEach(() => vi.useRealTimers())

  it('reads the unread count on mount, and again when the window gets focus', async () => {
    count(3)
    const { result } = await mount()
    expect(result.current.unreadCount).toBe(3)

    count(5)
    await act(async () => {
      window.dispatchEvent(new Event('focus'))
      await vi.advanceTimersByTimeAsync(0)
    })
    expect(result.current.unreadCount).toBe(5)
  })

  it('polls at the interval the SERVER reports, not a hardcoded one', async () => {
    count(1, 60_000)
    await mount()
    expect(unreadCount).toHaveBeenCalledTimes(1)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(59_000)
    })
    expect(unreadCount).toHaveBeenCalledTimes(1)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_500)
    })
    expect(unreadCount).toHaveBeenCalledTimes(2)
  })

  it('a failed poll keeps the badge rather than flashing it to 0, and raises no toast', async () => {
    count(4)
    const { result } = await mount()
    unreadCount.mockRejectedValue(new Error('network'))
    await act(async () => {
      window.dispatchEvent(new Event('focus'))
      await vi.advanceTimersByTimeAsync(0)
    })
    expect(result.current.unreadCount).toBe(4)
    expect(toastError).not.toHaveBeenCalled()
  })

  it('loads the list and hands back what it loaded (the bell marks read up to it)', async () => {
    const a = item('a')
    feed([a])
    const { result } = await mount()
    let loaded: ActivityItem[] | null = null
    await act(async () => {
      loaded = await result.current.loadItems()
    })
    expect(loaded).toEqual([a])
    expect(result.current.items).toEqual([a])
    expect(list).toHaveBeenCalledWith({ limit: 25 })
  })

  it('a failed load says so and returns null (nothing is marked read)', async () => {
    list.mockRejectedValue(new Error('boom'))
    const { result } = await mount()
    let loaded: ActivityItem[] | null | undefined
    await act(async () => {
      loaded = await result.current.loadItems()
    })
    expect(loaded).toBeNull()
    expect(toastError).toHaveBeenCalledWith('Failed to load activity')
  })

  it('acknowledge shows everything read; clearLocal empties this side — neither calls the server', async () => {
    const a = item('a')
    count(2)
    feed([a])
    const { result } = await mount()
    await act(async () => {
      await result.current.loadItems()
    })

    act(() => result.current.acknowledge())
    expect(result.current.unreadCount).toBe(0)
    expect(result.current.items[0]?.unread).toBe(false)

    act(() => result.current.clearLocal())
    expect(result.current.items).toEqual([])
    expect(dismissApi).not.toHaveBeenCalled()
  })

  it('X removes the row at once, quietly', async () => {
    const a = item('a')
    const b = item('bb')
    count(2)
    feed([a, b])
    const { result } = await mount()
    await act(async () => {
      await result.current.loadItems()
    })
    await act(async () => {
      await result.current.dismiss(a)
    })
    expect(result.current.items.map(i => i.id)).toEqual(['bb'])
    expect(result.current.unreadCount).toBe(1)
    expect(dismissApi).toHaveBeenCalledWith('a')
    expect(toastError).not.toHaveBeenCalled()
  })

  it('if the server refuses, the row and the badge come back', async () => {
    const a = item('a')
    const b = item('bb')
    count(2)
    feed([a, b])
    dismissApi.mockRejectedValue(new Error('403'))
    const { result } = await mount()
    await act(async () => {
      await result.current.loadItems()
    })
    await act(async () => {
      await result.current.dismiss(a)
    })
    expect(result.current.items.map(i => i.id).sort()).toEqual(['a', 'bb'])
    expect(result.current.unreadCount).toBe(2)
    expect(toastError).toHaveBeenCalledWith("Couldn't remove the notification")
  })

  it('removing an already-read row does not move the badge', async () => {
    const read = item('a', { unread: false })
    count(1)
    feed([read])
    const { result } = await mount()
    await act(async () => {
      await result.current.loadItems()
    })
    await act(async () => {
      await result.current.dismiss(read)
    })
    expect(result.current.unreadCount).toBe(1)
  })
})
