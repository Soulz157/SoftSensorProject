'use client'

import { useCallback, useEffect, useState } from 'react'
import { useSession } from 'next-auth/react'
import { userService } from '@/services/user'
import type { UsersSummary } from '@/types'

/**
 * Platform plan totals for the Users page header. A failure is `error` with
 * `data` cleared: the header then shows "—", never stale numbers.
 */
export function useUsersSummary(revision = 0) {
  const { status } = useSession()
  const [data, setData] = useState<UsersSummary | null>(null)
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
        const res = await userService.getUsersSummary()
        if (!ignore) setData(res.data)
      } catch {
        if (!ignore) {
          setData(null)
          setError("Couldn't load the plan summary.")
        }
      }
    })
    return () => {
      ignore = true
    }
  }, [status, nonce, revision])

  const refetch = useCallback(() => setNonce(n => n + 1), [])

  return { data, error, refetch }
}
