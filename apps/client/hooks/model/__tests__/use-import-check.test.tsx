import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import type { ReactNode } from 'react'
import { useImportCheck } from '../use-import-check'
import { modelDraftRunService } from '@/services/model-draft'
import { modelImportService } from '@/services/model-import'
import { mpImportRunIdAtom } from '@/store/model-import'
import {
  mpArtifactRefAtom,
  mpServerDraftIdAtom,
  mpTrainStateAtom,
  mpTrainingResultAtom,
} from '@/store/model-pipeline'

vi.mock('@/services/model-draft', () => ({
  modelDraftRunService: { get: vi.fn() },
  modelDraftService: { create: vi.fn(), patch: vi.fn() },
}))
vi.mock('@/services/model-import', () => ({
  modelImportService: { startRun: vi.fn() },
}))

/**
 * MODEL-IMPORT-005. The upload path unlocks Evaluation through the SAME atoms a
 * training run does, so Steps 4–6 need no change — and a refused model must stop
 * at Step 3 with the server's own reason.
 */

const run = vi.mocked(modelDraftRunService.get)
const startRun = vi.mocked(modelImportService.startRun)

function rendered() {
  const store = createStore()
  store.set(mpServerDraftIdAtom, 'draft-1')
  const wrapper = ({ children }: { children: ReactNode }) => (
    <Provider store={store}>{children}</Provider>
  )
  return { store, ...renderHook(() => useImportCheck(), { wrapper }) }
}

function runRow(over: Record<string, unknown> = {}) {
  return {
    data: {
      id: 'run-1',
      status: 'SUCCEEDED',
      algorithm: 'imported',
      metrics: { r2: 0.9, rmse: 1.2 },
      createdAt: '2026-11-24T08:00:00.000Z',
      finishedAt: '2026-11-24T08:01:00.000Z',
      cvFoldsKey: null,
      modelKey: 'drafts/draft-1/runs/run-1/model.joblib',
      failureReason: null,
      logs: [{ message: 'scored 120 rows' }],
      ...over,
    },
  } as never
}

beforeEach(() => {
  vi.useFakeTimers()
  startRun.mockResolvedValue({
    data: { runId: 'run-1', importId: 'imp-1' },
  } as never)
})

afterEach(() => {
  vi.useRealTimers()
  vi.clearAllMocks()
})

describe('useImportCheck', () => {
  it('starts the check with the split as a fraction and polls that run', async () => {
    run.mockResolvedValue(runRow({ status: 'RUNNING' }))
    const { result, store } = rendered()

    await act(async () => {
      await result.current.start(0.6)
    })

    expect(startRun).toHaveBeenCalledWith('draft-1', { trainTestSplit: 0.6 })
    expect(run).toHaveBeenCalledWith('draft-1', 'run-1')
    expect(store.get(mpImportRunIdAtom)).toBe('run-1')
    expect(store.get(mpTrainStateAtom).status).toBe('training')
  })

  it('on success hands Evaluation the same result a training run would', async () => {
    run.mockResolvedValue(runRow())
    const { store, result } = rendered()

    await act(async () => {
      await result.current.start(0.5)
    })

    expect(store.get(mpTrainStateAtom).status).toBe('done')
    expect(store.get(mpTrainingResultAtom)).toMatchObject({
      runId: 'run-1',
      algorithm: 'imported',
      metrics: { r2: 0.9, rmse: 1.2 },
    })
    expect(store.get(mpArtifactRefAtom)).toBe(
      'drafts/draft-1/runs/run-1/model.joblib',
    )
  })

  it('keeps polling until the run finishes', async () => {
    run
      .mockResolvedValueOnce(runRow({ status: 'QUEUED' }))
      .mockResolvedValue(runRow())
    const { store, result } = rendered()

    await act(async () => {
      await result.current.start(0.5)
    })
    expect(store.get(mpTrainStateAtom).status).toBe('training')

    await act(async () => {
      await vi.advanceTimersByTimeAsync(2500)
    })
    expect(store.get(mpTrainStateAtom).status).toBe('done')
  })

  it('stops with the server reason when the model is refused, and writes no result', async () => {
    run.mockResolvedValue(
      runRow({
        status: 'FAILED',
        failureReason: 'This file is not a scikit-learn Pipeline.',
      }),
    )
    const { store, result } = rendered()

    await act(async () => {
      await result.current.start(0.5)
    })

    expect(store.get(mpTrainStateAtom)).toMatchObject({
      status: 'error',
      error: 'This file is not a scikit-learn Pipeline.',
    })
    expect(store.get(mpTrainingResultAtom)).toBeNull()
  })

  it('names a failed run that recorded no reason rather than showing nothing', async () => {
    run.mockResolvedValue(runRow({ status: 'CANCELED', failureReason: null }))
    const { store, result } = rendered()

    await act(async () => {
      await result.current.start(0.5)
    })

    expect(store.get(mpTrainStateAtom).error).toMatch(/canceled/)
  })

  it('shows the reason when the check cannot even start', async () => {
    startRun.mockRejectedValue(new Error('Upload a model file first.'))
    const { store, result } = rendered()

    await act(async () => {
      await result.current.start(0.5)
    })

    expect(store.get(mpTrainStateAtom)).toMatchObject({
      status: 'error',
      error: 'Upload a model file first.',
    })
    expect(run).not.toHaveBeenCalled()
  })

  it('survives one dropped poll but gives up after three in a row', async () => {
    run.mockRejectedValue(new Error('network'))
    const { store, result } = rendered()

    await act(async () => {
      await result.current.start(0.5)
    })
    expect(store.get(mpTrainStateAtom).status).toBe('training')

    await act(async () => {
      await vi.advanceTimersByTimeAsync(2500 * 2)
    })
    expect(store.get(mpTrainStateAtom)).toMatchObject({
      status: 'error',
      error: 'network',
    })
  })

  it('reset returns to idle and forgets the run', async () => {
    run.mockResolvedValue(runRow({ status: 'RUNNING' }))
    const { store, result } = rendered()
    await act(async () => {
      await result.current.start(0.5)
    })

    act(() => result.current.reset())

    expect(store.get(mpTrainStateAtom).status).toBe('idle')
    expect(store.get(mpImportRunIdAtom)).toBeNull()
  })
})
