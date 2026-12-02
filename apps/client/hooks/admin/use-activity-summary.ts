'use client'

import { useCallback, useEffect, useState } from 'react'
import { useSession } from 'next-auth/react'
import { activityService } from '@/services/activity'
import type { ActivitySummary } from '@/types'

/**
 * Platform totals for the Activity Log header and its workspace card: who
 * signed in, and which workspaces people worked in, over the last 7 days. A
 * failure is `error` with `data` cleared, never stale numbers beside it.
 */
export function useActivitySummary() {
  const { status } = useSession()
  const [data, setData] = useState<ActivitySummary | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [nonce, setNonce] = useState(0)

  useEffect(() => {
    if (status !== 'authenticated') return
    let ignore = false
    // `queueMicrotask`: state is set after the effect body, not inside it.
    queueMicrotask(async () => {
      if (ignore) return
      setError(null)
      try {
        const res = await activityService.getActivitySummary()
        if (!ignore) setData(res.data)
      } catch {
        if (!ignore) {
          setData(null)
          setError("Couldn't load workspace activity.")
        }
      }
    })
    return () => {
      ignore = true
    }
  }, [status, nonce])

  const refetch = useCallback(() => setNonce(n => n + 1), [])

  return {
    data,
    loading: data === null && error === null,
    error,
    refetch,
  }
}
