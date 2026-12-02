'use client'

import { useCallback, useEffect, useRef } from 'react'
import { useAtom, useSetAtom } from 'jotai'
import { modelDraftRunService } from '@/services/model-draft'
import { modelImportService } from '@/services/model-import'
import { mpImportRunIdAtom } from '@/store/model-import'
import {
  mpArtifactRefAtom,
  mpTrainStateAtom,
  mpTrainingResultAtom,
  type Algorithm,
  type TrainState,
} from '@/store/model-pipeline'
import { useModelDraftSync } from './use-model-draft-sync'

const POLL_MS = 2500
/** Tolerate this many transient poll misses in a row before surfacing an error. */
const MAX_CONSECUTIVE_POLL_FAILURES = 3

export interface UseImportCheckResult extends TrainState {
  /** Check the uploaded model in the sandbox container and score it. */
  start: (trainTestSplit: number) => Promise<void>
  reset: () => void
}

/**
 * MODEL-IMPORT-005. Step 3 of the upload path: check the uploaded model and
 * score it on the later part of the picked range.
 *
 * Reports through the SAME atoms a training run does (`mpTrainStateAtom`,
 * `mpTrainingResultAtom`, `mpArtifactRefAtom`), which is what keeps Steps 4–6
 * unchanged: a scored upload unlocks Evaluation exactly as a finished training
 * does. No Model row is created here — only Save Model does that.
 *
 * A refused model ends in `error` with the server's own reason, which is
 * written for the user ("this is not a scikit-learn Pipeline", "it expects
 * different columns", …), and the check can simply be started again.
 */
export function useImportCheck(): UseImportCheckResult {
  const [trainState, setTrainState] = useAtom(mpTrainStateAtom)
  const setTrainingResult = useSetAtom(mpTrainingResultAtom)
  const setArtifactRef = useSetAtom(mpArtifactRefAtom)
  const [runId, setRunId] = useAtom(mpImportRunIdAtom)
  const { ensureDraftId } = useModelDraftSync({ autoSync: false })

  const timer = useRef<ReturnType<typeof setInterval> | null>(null)
  const failures = useRef(0)
  /** The run being polled: a tick for any other run is stale and ignored. */
  const active = useRef<string | null>(null)

  const stopPolling = useCallback(() => {
    if (timer.current) clearInterval(timer.current)
    timer.current = null
  }, [])

  useEffect(() => stopPolling, [stopPolling])

  const poll = useCallback(
    (draftId: string, id: string) => {
      stopPolling()
      failures.current = 0
      active.current = id

      const tick = async () => {
        try {
          const res = await modelDraftRunService.get(draftId, id)
          if (active.current !== id) return
          failures.current = 0
          const run = res.data
          const lastLog = run.logs[run.logs.length - 1]?.message

          if (run.status === 'QUEUED' || run.status === 'RUNNING') {
            setTrainState({ status: 'training', progress: 0, lastLog })
            return
          }

          stopPolling()
          if (run.status === 'SUCCEEDED') {
            setTrainingResult({
              runId: run.id,
              // An uploaded model's algorithm is 'imported'; later steps carry
              // the string through without branching on it.
              algorithm: run.algorithm as Algorithm,
              metrics: run.metrics,
              trainedAt: run.finishedAt ?? run.createdAt,
              cvFoldsKey: run.cvFoldsKey,
            })
            setArtifactRef(run.modelKey ?? null)
            setTrainState({ status: 'done', progress: 100, lastLog })
          } else {
            setTrainState({
              status: 'error',
              progress: 0,
              error:
                run.failureReason ??
                `The check ${run.status.toLowerCase()} with no reason recorded.`,
              lastLog,
            })
          }
        } catch (err) {
          failures.current += 1
          if (failures.current < MAX_CONSECUTIVE_POLL_FAILURES) return
          stopPolling()
          setTrainState({
            status: 'error',
            progress: 0,
            error:
              err instanceof Error && err.message
                ? err.message
                : 'Lost connection while checking on the model.',
          })
        }
      }

      void tick()
      timer.current = setInterval(() => void tick(), POLL_MS)
    },
    [setArtifactRef, setTrainState, setTrainingResult, stopPolling],
  )

  const start = useCallback(
    async (trainTestSplit: number) => {
      setTrainState({ status: 'training', progress: 0 })
      try {
        const draftId = await ensureDraftId()
        if (!draftId) throw new Error('Choose the workspace first.')
        const started = await modelImportService.startRun(draftId, {
          trainTestSplit,
        })
        setRunId(started.data.runId)
        poll(draftId, started.data.runId)
      } catch (err) {
        setTrainState({
          status: 'error',
          progress: 0,
          error:
            err instanceof Error && err.message
              ? err.message
              : 'Could not start the check.',
        })
      }
    },
    [ensureDraftId, poll, setRunId, setTrainState],
  )

  const reset = useCallback(() => {
    stopPolling()
    active.current = null
    setRunId(null)
    setTrainState({ status: 'idle', progress: 0 })
  }, [setRunId, setTrainState, stopPolling])

  // Reconnect after a remount (Step 3 -> elsewhere -> Step 3) while the check
  // is still running server-side.
  const resumed = useRef(false)
  useEffect(() => {
    if (resumed.current) return
    resumed.current = true
    if (trainState.status !== 'training' || !runId || timer.current) return
    void ensureDraftId().then(draftId => {
      if (draftId) poll(draftId, runId)
    })
    // One-shot reconnect on mount, not a subscription to every change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  return { ...trainState, start, reset }
}
