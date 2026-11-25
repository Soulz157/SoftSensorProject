'use client'

import { useEffect, useState } from 'react'
import { useAtom, useAtomValue } from 'jotai'
import { modelImportService } from '@/services/model-import'
import { mpImportFileAtom } from '@/store/model-import'
import { mpServerDraftIdAtom } from '@/store/model-pipeline'

const POLL_MS = 2000
/** Past this the inspection is treated as lost, so the user is never left
 *  waiting on a spinner: they pick the inputs by hand instead. */
export const INSPECTION_TIMEOUT_MS = 120_000

export interface UseImportInspectionResult {
  /** Waiting for the isolated container to read the file. */
  inspecting: boolean
  /** It took too long; the inputs have to be picked by hand. */
  timedOut: boolean
}

/**
 * MODEL-IMPORT-005. Right after an upload the file is read in an isolated
 * container to learn which inputs the model expects. This waits for that
 * answer and writes it into the same atom the upload filled, so the Step 1
 * panel reads one value.
 *
 * The answer is a hint: when it never comes (an older server, a container that
 * died) Step 1 still works by hand, and the Step 3 check stays the authority.
 */
export function useImportInspection(): UseImportInspectionResult {
  const draftId = useAtomValue(mpServerDraftIdAtom)
  const [file, setFile] = useAtom(mpImportFileAtom)
  const [timedOutFor, setTimedOutFor] = useState<string | null>(null)

  const status = file?.inspection?.status
  const waiting = status === 'PENDING' || status === 'RUNNING'
  const fileId = file?.id ?? null

  useEffect(() => {
    if (!waiting || !draftId || !fileId) return
    let stopped = false
    const started = Date.now()
    const timer = setInterval(() => {
      if (Date.now() - started > INSPECTION_TIMEOUT_MS) {
        clearInterval(timer)
        if (!stopped) setTimedOutFor(fileId)
        return
      }
      modelImportService
        .get(draftId)
        .then(res => {
          // A newer upload replaced this one meanwhile: leave it alone.
          if (stopped || !res.data || res.data.id !== fileId) return
          setFile(res.data)
        })
        // A dropped poll is retried on the next tick.
        .catch(() => undefined)
    }, POLL_MS)
    return () => {
      stopped = true
      clearInterval(timer)
    }
  }, [waiting, draftId, fileId, setFile])

  const timedOut = waiting && timedOutFor === fileId
  return { inspecting: waiting && !timedOut, timedOut }
}
