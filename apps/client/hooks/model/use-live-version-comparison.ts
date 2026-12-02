'use client'

import { useEffect, useState } from 'react'
import { useAtomValue } from 'jotai'
import {
  modelImportService,
  type LiveVersionComparison,
} from '@/services/model-import'
import { mpServerDraftIdAtom } from '@/store/model-pipeline'

export interface UseLiveVersionComparisonResult {
  comparison: LiveVersionComparison | null
  loading: boolean
  error: string | null
}

/**
 * MODEL-IMPORT-010. The upload and the model's live version scored on the same
 * reference rows, read once per checked run. `runId` is the check's run: a new
 * check means new rows, so it reads again. `enabled` false (not a new version,
 * or not checked yet) reads nothing.
 */
export function useLiveVersionComparison(
  enabled: boolean,
  runId: string | null,
): UseLiveVersionComparisonResult {
  const draftId = useAtomValue(mpServerDraftIdAtom)
  const key = enabled && draftId && runId ? `${draftId}:${runId}` : null
  const [settled, setSettled] = useState<{
    key: string
    comparison: LiveVersionComparison | null
    error: string | null
  } | null>(null)

  useEffect(() => {
    if (!key || !draftId) return
    let live = true
    modelImportService
      .compareWithLive(draftId)
      .then(res => {
        if (live) setSettled({ key, comparison: res.data, error: null })
      })
      .catch((err: unknown) => {
        if (!live) return
        setSettled({
          key,
          comparison: null,
          error:
            err instanceof Error && err.message
              ? err.message
              : 'Could not compare with the live version.',
        })
      })
    return () => {
      live = false
    }
  }, [key, draftId])

  const current = settled && settled.key === key ? settled : null
  return {
    comparison: current?.comparison ?? null,
    loading: key !== null && current === null,
    error: current?.error ?? null,
  }
}
