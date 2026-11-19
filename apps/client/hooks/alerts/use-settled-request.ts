'use client'

import { useCallback, useEffect, useState } from 'react'

interface Settled<T> {
  /** The request this answer belongs to. */
  key: string
  data: T | null
  error: boolean
}

/**
 * One keyed read, for the Daily summary hooks. `loading` is DERIVED — "the
 * settled answer is not for the current key" — so the effect never sets
 * state on its way in, and a slower answer for an old key can never
 * overwrite a newer one (stepping through days quickly). The previous answer
 * stays on screen while the next one loads.
 */
export function useSettledRequest<T>(baseKey: string, load: () => Promise<T>) {
  const [attempt, setAttempt] = useState(0)
  const [settled, setSettled] = useState<Settled<T> | null>(null)
  const key = `${baseKey}|${attempt}`

  useEffect(() => {
    let cancelled = false
    load()
      .then(data => {
        if (!cancelled) setSettled({ key, data, error: false })
      })
      .catch(() => {
        if (!cancelled) {
          setSettled(prev => ({ key, data: prev?.data ?? null, error: true }))
        }
      })
    return () => {
      cancelled = true
    }
    // `load` is rebuilt every render by its caller; the key says when to read.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])

  const retry = useCallback(() => setAttempt(n => n + 1), [])
  return {
    data: settled?.data ?? null,
    loading: settled?.key !== key,
    error: settled?.key === key && settled.error,
    retry,
  }
}
