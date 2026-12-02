'use client'

import { useCallback, useEffect, useState } from 'react'
import { notificationFeedService } from '@/services/notification'
import type { HealthTimeline } from '@/lib/model-health-timeline'

interface Result {
  timeline: HealthTimeline | null
  loading: boolean
  error: string | null
  /** Refetch now — after an acknowledge, note or shelve. */
  reload: () => void
}

interface Loaded {
  /** The request this result answers — `loading` is "not this one yet". */
  key: string
  timeline: HealthTimeline | null
  error: string | null
}

/**
 * MODEL-HEALTH-TIMELINE. The model's health story for the Monitoring tab.
 * Refetches when `refreshKey` moves (the page bumps it after a Run Predict
 * or a status change), keeping the last good timeline on screen meanwhile.
 */
export function useModelHealthTimeline(
  modelId: string,
  refreshKey = 0,
): Result {
  const [bump, setBump] = useState(0)
  const key = `${modelId}:${refreshKey}:${bump}`
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const reload = useCallback(() => setBump(n => n + 1), [])

  useEffect(() => {
    let cancelled = false
    notificationFeedService
      .modelTimeline(modelId)
      .then(res => {
        if (!cancelled) setLoaded({ key, timeline: res.data, error: null })
      })
      .catch((err: unknown) => {
        if (cancelled) return
        setLoaded(prev => ({
          key,
          // Keep the last good timeline on screen; say the refresh failed.
          timeline: prev?.timeline ?? null,
          error:
            err instanceof Error ? err.message : 'Could not load the timeline.',
        }))
      })
    return () => {
      cancelled = true
    }
  }, [key, modelId])

  return {
    timeline: loaded?.timeline ?? null,
    loading: loaded?.key !== key,
    error: loaded?.error ?? null,
    reload,
  }
}
