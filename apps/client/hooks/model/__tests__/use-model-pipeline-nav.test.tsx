import { describe, it, expect, beforeEach } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import { useModelPipelineNav } from '../use-model-pipeline-nav'
import {
  mpEquipmentIdAtom,
  mpNameAtom,
  mpPlantIdAtom,
  mpWorkspaceIdAtom,
  mpCurrentStepAtom,
  mpHighestUnlockedAtom,
  mpTrainStateAtom,
} from '@/store/model-pipeline'
import type { SavedDataset } from '@/store/datasets'
import { mpImportFileAtom, mpPathAtom } from '@/store/model-import'
import type { ModelImportInfo } from '@/services/model-import'

/**
 * MODEL-FLOW-010-T02 / V01, superseded by MODEL-FLOW-013-T01. The wizard
 * first went from 4 steps to 5 (Dataset Review inserted at 2, Training
 * Config/Evaluation/Save Model shifted to 3/4/5 — nine
 * `setHighestUnlocked(prev => Math.min(prev, 2))` relock calls became
 * `Math.min(prev, 3)`), then from 5 to 6 (Model Selection inserted at 4,
 * Evaluation/Save Model shifted to 5/6 — the nine relock calls stay at `3`
 * unchanged, since a step inserted AFTER Training Config doesn't change
 * what a Training-Config edit invalidates). Both renumberings typecheck
 * regardless of correctness; this is the unit-level regression guard for
 * both, at a fraction of a live browser walk's cost.
 */

let store: ReturnType<typeof createStore>

const DATASET: SavedDataset = {
  id: 'ds-1',
  name: 'Dataset 1',
  workspaceId: 'ws-1',
  currentArtifactId: 'art-1',
} as SavedDataset

beforeEach(() => {
  store = createStore()
})

function renderNav() {
  return renderHook(() => useModelPipelineNav(), {
    wrapper: ({ children }) => <Provider store={store}>{children}</Provider>,
  })
}

describe('useModelPipelineNav — 6-step renumbering (MODEL-FLOW-013-T01)', () => {
  it('canAdvance(2) (Dataset Review) gates on a selected dataset alone', () => {
    const { result } = renderNav()
    expect(result.current.canAdvance(2)).toBe(false)

    act(() => result.current.setSelectedDataset(DATASET))
    expect(result.current.canAdvance(2)).toBe(true)
  })

  it('canAdvance(3) (Training Config) gates on training being done, not on step 2', () => {
    const { result } = renderNav()
    expect(result.current.canAdvance(3)).toBe(false)

    act(() => store.set(mpTrainStateAtom, { status: 'done', progress: 100 }))
    expect(result.current.canAdvance(3)).toBe(true)
  })

  it('canAdvance(4) (Model Selection) mirrors canAdvance(3) — the same trainState gate, so a re-triggered failure blocks advancing past it', () => {
    const { result } = renderNav()
    expect(result.current.canAdvance(4)).toBe(false)

    act(() => store.set(mpTrainStateAtom, { status: 'done', progress: 100 }))
    expect(result.current.canAdvance(4)).toBe(true)

    act(() => store.set(mpTrainStateAtom, { status: 'error', progress: 0 }))
    expect(result.current.canAdvance(4)).toBe(false)
  })

  it('canAdvance(5) (Evaluation) is unconditionally true once reached; canAdvance(6) (Save Model) is always false', () => {
    const { result } = renderNav()
    expect(result.current.canAdvance(5)).toBe(true)
    expect(result.current.canAdvance(6)).toBe(false)
  })

  // MODEL-FLOW-014-T08: the per-field relock setters this suite used to
  // exercise here (setAlgorithm, setTargetVariable, setHyperparameter, …)
  // are gone from this hook — Step 3 edits a local draft and relocks once
  // on Apply via the shared `useCommitRunConfig`. That relock behaviour
  // (including the "must never RAISE highestUnlocked" case the middle test
  // above pinned) is now covered in use-run-config-draft.test.tsx instead.

  it('picking a different dataset still relocks highestUnlocked to 1, unchanged by the renumbering', () => {
    store.set(mpHighestUnlockedAtom, 5)
    const { result } = renderNav()

    act(() => result.current.setSelectedDataset(DATASET))

    expect(result.current.highestUnlocked).toBe(1)
  })

  it('goTo clamps to [1, 6] and to highestUnlocked', () => {
    store.set(mpHighestUnlockedAtom, 3)
    const { result } = renderNav()

    act(() => result.current.goTo(99))
    expect(result.current.currentStep).toBe(1) // 99 > highestUnlocked(3), rejected

    act(() => result.current.goTo(6))
    expect(result.current.currentStep).toBe(1) // 6 > highestUnlocked(3), rejected

    act(() => result.current.goTo(3))
    expect(result.current.currentStep).toBe(3)
  })

  it('goTo rejects a step beyond MP_TOTAL_STEPS(6) even when highestUnlocked would allow it', () => {
    store.set(mpHighestUnlockedAtom, 10)
    const { result } = renderNav()

    act(() => result.current.goTo(7))
    expect(result.current.currentStep).toBe(1) // 7 > MP_TOTAL_STEPS(6), rejected

    act(() => result.current.goTo(6))
    expect(result.current.currentStep).toBe(6)
  })

  it('next() walks Dataset Review (2) forward into Training Config (3) once a dataset is selected', () => {
    const { result } = renderNav()
    act(() => result.current.setSelectedDataset(DATASET))
    act(() => store.set(mpCurrentStepAtom, 2))

    act(() => result.current.next())

    expect(result.current.currentStep).toBe(3)
    expect(result.current.highestUnlocked).toBe(3)
  })
})

/**
 * MODEL-IMPORT-005. On the upload path Step 1 also needs the model file; the
 * trained path must not care about it at all.
 */
describe('useModelPipelineNav — Step 1 on the upload path (MODEL-IMPORT-005)', () => {
  const FILE = {
    id: 'imp-1',
    fileName: 'boiler.joblib',
    sizeBytes: 2048,
    status: 'UPLOADED',
    approvedAt: null,
  } as ModelImportInfo

  function filledStepOne() {
    store.set(mpNameAtom, 'Boiler')
    store.set(mpWorkspaceIdAtom, 'ws-1')
    store.set(mpPlantIdAtom, 'plant-1')
    store.set(mpEquipmentIdAtom, 'eq-1')
  }

  it('needs the uploaded file as well as the dataset', () => {
    filledStepOne()
    store.set(mpPathAtom, 'upload')
    const { result } = renderNav()

    act(() => result.current.setSelectedDataset(DATASET))
    expect(result.current.canAdvance(1)).toBe(false)

    act(() => store.set(mpImportFileAtom, FILE))
    expect(result.current.canAdvance(1)).toBe(true)
  })

  it('does not ask a trained model for a file', () => {
    filledStepOne()
    const { result } = renderNav()

    act(() => result.current.setSelectedDataset(DATASET))

    expect(store.get(mpPathAtom)).toBe('train')
    expect(result.current.canAdvance(1)).toBe(true)
  })

  it('resetPipeline (a workspace or plant change) keeps Upload chosen but drops the old draft’s file', () => {
    store.set(mpPathAtom, 'upload')
    store.set(mpImportFileAtom, FILE)
    const { result } = renderNav()

    act(() => result.current.resetPipeline())

    expect(store.get(mpPathAtom)).toBe('upload')
    expect(store.get(mpImportFileAtom)).toBeNull()
  })
})
