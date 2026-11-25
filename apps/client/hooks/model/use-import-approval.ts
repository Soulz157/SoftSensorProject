'use client'

import { useCallback, useEffect, useState } from 'react'
import { useAtom, useAtomValue } from 'jotai'
import { modelImportService } from '@/services/model-import'
import { mpImportFileAtom } from '@/store/model-import'
import { mpServerDraftIdAtom } from '@/store/model-pipeline'

export interface UseImportApprovalResult {
  /** Reading the draft's upload from the server right now. */
  checking: boolean
  /** Why the last read failed, or null. */
  error: string | null
  refresh: () => Promise<void>
}

/**
 * MODEL-IMPORT-005. Keeps the uploaded file's approval current on the Save step.
 *
 * Approval is an administrator's decision made after the file was uploaded, so
 * the copy Step 1 stored can be stale by the time the user reaches Save. This
 * re-reads it once on mount and on demand ("Check again" after an approval),
 * writing it to the same atom Step 1 filled so everything reads one value.
 */
export function useImportApproval(enabled: boolean): UseImportApprovalResult {
  const draftId = useAtomValue(mpServerDraftIdAtom)
  const [, setFile] = useAtom(mpImportFileAtom)
  const [checking, setChecking] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const reason = (err: unknown) =>
    err instanceof Error && err.message
      ? err.message
      : 'Could not read the approval status.'

  // On demand ("Check again" after an approval). An event handler, so it may
  // show its own progress.
  const refresh = useCallback(async () => {
    if (!draftId) return
    setChecking(true)
    setError(null)
    try {
      const res = await modelImportService.get(draftId)
      // A draft with no upload leaves the stored value alone: the gate treats
      // a missing file as "not approved" either way.
      if (res.data) setFile(res.data)
    } catch (err) {
      setError(reason(err))
    } finally {
      setChecking(false)
    }
  }, [draftId, setFile])

  // Once on mount. State is set only after the request settles, never in the
  // effect body itself.
  useEffect(() => {
    if (!enabled || !draftId) return
    let cancelled = false
    modelImportService
      .get(draftId)
      .then(res => {
        if (!cancelled && res.data) setFile(res.data)
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(reason(err))
      })
    return () => {
      cancelled = true
    }
  }, [enabled, draftId, setFile])

  return { checking, error, refresh }
}
