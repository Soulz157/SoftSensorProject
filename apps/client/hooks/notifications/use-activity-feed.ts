'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import {
  activityFeedService,
  type ActivityItem,
} from '@/services/activity-feed'

const FALLBACK_POLL_MS = 300_000 // the notification sweep's own default

/**
 * The platform-activity half of the navbar bell (plans, workspaces, members,
 * data sources, quotas). Separate from `useNotifications` (model events) on
 * purpose — different source, same bell — and, like it, best-effort: a failed
 * poll keeps what is shown rather than flashing the badge to 0.
 *
 * Read state and "Clear all" are the model feed's own (one watermark for the
 * whole bell), so this hook never calls them: the bell does, once, with the
 * newest time across both lists, and then tells this hook through
 * `acknowledge` / `clearLocal`.
 */
export function useActivityFeed() {
  const [unreadCount, setUnreadCount] = useState(0)
  const [items, setItems] = useState<ActivityItem[]>([])
  const pollIntervalRef = useRef(FALLBACK_POLL_MS)

  useEffect(() => {
    let cancelled = false
    let timer: ReturnType<typeof setTimeout> | undefined

    const poll = async () => {
      try {
        const res = await activityFeedService.unreadCount()
        if (cancelled) return
        setUnreadCount(res.data.count)
        if (res.data.pollIntervalMs > 0) {
          pollIntervalRef.current = res.data.pollIntervalMs
        }
      } catch {
        // see the hook's own comment
      }
    }
    // A timeout chain, not setInterval: each wait uses the interval the
    // server reported on the latest poll.
    const schedule = () => {
      timer = setTimeout(() => {
        void poll().finally(() => {
          if (!cancelled) schedule()
        })
      }, pollIntervalRef.current)
    }

    void poll().finally(() => {
      if (!cancelled) schedule()
    })
    const onFocus = () => void poll()
    window.addEventListener('focus', onFocus)
    return () => {
      cancelled = true
      window.removeEventListener('focus', onFocus)
      clearTimeout(timer)
    }
  }, [])

  /** Returns what was loaded (null on failure), so the bell can mark read
   *  only up to what the user was actually shown. */
  const loadItems = useCallback(async (): Promise<ActivityItem[] | null> => {
    try {
      const res = await activityFeedService.list({ limit: 25 })
      setItems(res.data.items)
      return res.data.items
    } catch {
      toast.error('Failed to load activity')
      return null
    }
  }, [])

  /** The bell marked everything read (the shared watermark): show it. */
  const acknowledge = useCallback(() => {
    setUnreadCount(0)
    setItems(prev => prev.map(item => ({ ...item, unread: false })))
  }, [])

  /** The bell cleared everything (the shared watermark): empty this side. */
  const clearLocal = useCallback(() => {
    setItems([])
    setUnreadCount(0)
  }, [])

  /** The row's X — removes it from THIS user's bell. Silent on success; on
   *  failure the row comes back. */
  const dismiss = useCallback(async (item: ActivityItem) => {
    setItems(prev => prev.filter(i => i.id !== item.id))
    if (item.unread) setUnreadCount(c => Math.max(0, c - 1))
    try {
      await activityFeedService.dismiss(item.id)
    } catch {
      setItems(prev =>
        [...prev, item].sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
      )
      if (item.unread) setUnreadCount(c => c + 1)
      toast.error("Couldn't remove the notification")
    }
  }, [])

  return { items, unreadCount, loadItems, acknowledge, clearLocal, dismiss }
}
