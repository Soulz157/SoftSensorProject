'use client'

import { useCallback, useEffect, useState } from 'react'
import {
  userNotificationService,
  type UserNotificationItem,
} from '@/services/user-notification'

/** Account notices change on the scale of days, so a slow poll is plenty. */
const POLL_MS = 300_000

/**
 * The account-level half of the navbar bell: subscription-expiry notices.
 * Separate from `useNotifications` (model alerts) on purpose — different
 * source, different lifecycle (per-user read flag, no mute or dismiss), so
 * neither hook has to know about the other.
 *
 * Best-effort throughout: a failed poll keeps what is shown rather than
 * flashing the badge to 0 or raising a toast for background work.
 */
export function useUserNotifications() {
  const [items, setItems] = useState<UserNotificationItem[]>([])
  const [unreadCount, setUnreadCount] = useState(0)

  useEffect(() => {
    let cancelled = false
    const load = async () => {
      try {
        const res = await userNotificationService.list()
        if (cancelled) return
        setItems(res.data.items)
        setUnreadCount(res.data.unreadCount)
      } catch {
        // see the hook's own comment
      }
    }
    void load()
    const timer = setInterval(() => void load(), POLL_MS)
    const onFocus = () => void load()
    window.addEventListener('focus', onFocus)
    return () => {
      cancelled = true
      clearInterval(timer)
      window.removeEventListener('focus', onFocus)
    }
  }, [])

  /** Marks what is shown as read. On failure the badge is left as it was and
   *  the next poll reconciles it. */
  const markAllRead = useCallback(async () => {
    try {
      await userNotificationService.markRead()
      setUnreadCount(0)
      setItems(prev => prev.map(item => ({ ...item, read: true })))
    } catch {
      // see the hook's own comment
    }
  }, [])

  return { items, unreadCount, markAllRead }
}
