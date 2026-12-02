import { useCallback, useMemo } from 'react'
import { useAtom, useAtomValue, useSetAtom } from 'jotai'
import { useModels } from '@/hooks/workspace/use-models'
import { useWorkspaceModelLimit } from '@/hooks/workspace/use-workspace-model-limit'
import type { SavedDataset } from '@/store/datasets'
import {
  mpImportFileAtom,
  mpPathAtom,
  mpTargetModelAtom,
  clearImportDraftAtom,
} from '@/store/model-import'
import {
  MP_TOTAL_STEPS,
  mpAcceptanceCriteriaAtom,
  mpCurrentStepAtom,
  mpHighestUnlockedAtom,
  mpNameAtom,
  mpWorkspaceIdAtom,
  mpPlantIdAtom,
  mpEquipmentIdAtom,
  mpEditModelIdAtom,
  mpSelectedDatasetAtom,
  mpAlgorithmAtom,
  mpAlgorithmsAtom,
  mpExtraVariantsAtom,
  mpFindBestParamsAtom,
  mpTargetVariableAtom,
  mpHyperparamsAtom,
  mpPerAlgorithmHyperparamsAtom,
  mpTrainStateAtom,
  mpCreatedModelIdAtom,
  mpSelectedMetricsAtom,
  mpLossFunctionAtom,
  mpTrainTestSplitAtom,
  mpSeedAtom,
  mpNSplitsAtom,
  mpAutoRetrainAtom,
  mpRetrainWarnSdAtom,
  mpRetrainCriticalSdAtom,
  mpDriftMonitorAtom,
  mpServerDraftIdAtom,
  type Algorithm,
  type HyperparamValue,
} from '@/store/model-pipeline'
import type { AcceptanceCriterion } from '@/lib/acceptance-criteria'
import {
  DEFAULT_LOSS_FUNCTION,
  defaultHyperparams,
} from '@/lib/training-config'

export interface UsePipelineNavResult {
  currentStep: number
  highestUnlocked: number
  nameConflict: boolean
  /** MODEL-SERVE-041. Why the chosen workspace takes no more models (its cap
   *  is reached), or null. Never set while editing a saved model. */
  modelLimitNote: string | null
  selectedDataset: SavedDataset | null
  algorithm: Algorithm
  algorithms: Algorithm[]
  findBestParams: boolean
  targetVariables: string[]
  hyperparameters: Record<string, HyperparamValue>
  /** MODEL-FLOW-022-T02. Non-primary algorithms' values — see
   * `mpPerAlgorithmHyperparamsAtom`'s own doc comment for why the primary's
   * values never appear here. */
  perAlgorithmHyperparameters: Partial<
    Record<Algorithm, Record<string, HyperparamValue>>
  >
  lossFunction: string
  trainTestSplit: number
  /** MODEL-FLOW-014-T07. `undefined` means the user has not chosen one —
   * the server generates its own when omitted. */
  seed: number | undefined
  /** MODEL-FLOW-016-T10. `undefined` means Cross-Validation is off — see
   * `mpNSplitsAtom`'s own doc comment for the full contract. */
  nSplits: number | undefined
  /** MODEL-FLOW-019-T07. Advisory thresholds, committed on Apply like
   * `seed`/`nSplits` above — `useRunConfigDraft` writes the underlying
   * atom directly, so no setter is exposed here (same as those two). */
  acceptanceCriteria: AcceptanceCriterion[]
  autoRetrain: boolean
  warnSd: number
  criticalSd: number
  driftMonitor: boolean
  goTo: (step: number) => void
  next: () => void
  back: () => void
  canAdvance: (step: number) => boolean
  setSelectedDataset: (dataset: SavedDataset | null) => void
  setAutoRetrain: (on: boolean) => void
  setWarnSd: (sd: number) => void
  setCriticalSd: (sd: number) => void
  setDriftMonitor: (on: boolean) => void
  resetPipeline: () => void
}

/**
 * Wizard navigation + cascade invalidation for the 6-step Create Model flow
 * (MODEL-FLOW-013 renumbering — was 5 steps before Model Selection was
 * inserted): 1 Select Dataset (+ metadata) · 2 Dataset Review
 * (MODEL-FLOW-010) · 3 Training Configuration · 4 Model Selection
 * (MODEL-FLOW-013) · 5 Evaluation · 6 Save Model. All ETL (data source,
 * tags, raw fetch, cleansing) now lives in Data Studio — this hook only
 * tracks which `Dataset` was picked, review having no config of its own,
 * and the training config.
 */
export function useModelPipelineNav(): UsePipelineNavResult {
  const [currentStep, setCurrentStep] = useAtom(mpCurrentStepAtom)
  const [highestUnlocked, setHighestUnlocked] = useAtom(mpHighestUnlockedAtom)

  const name = useAtomValue(mpNameAtom)
  const workspaceId = useAtomValue(mpWorkspaceIdAtom)
  const plantId = useAtomValue(mpPlantIdAtom)
  const equipmentId = useAtomValue(mpEquipmentIdAtom)
  const editModelId = useAtomValue(mpEditModelIdAtom)
  const { data: workspaceModels } = useModels(workspaceId || null)
  const nameConflict = useMemo(() => {
    if (!workspaceModels) return false
    const trimmed = name.trim().toLowerCase()
    if (!trimmed) return false
    return workspaceModels.some(
      m => m.id !== editModelId && m.name.trim().toLowerCase() === trimmed,
    )
  }, [workspaceModels, name, editModelId])

  // MODEL-SERVE-041. Warn here, not at Save Model after a whole training run.
  const modelLimitNote = useWorkspaceModelLimit(workspaceId, !editModelId)

  const [selectedDataset, setSelectedDatasetAtom] = useAtom(
    mpSelectedDatasetAtom,
  )
  const [algorithm, setAlgorithmAtom] = useAtom(mpAlgorithmAtom)
  const [algorithms, setAlgorithmsAtom] = useAtom(mpAlgorithmsAtom)
  const [findBestParams, setFindBestParamsAtom] = useAtom(mpFindBestParamsAtom)
  const [targetVariables, setTargetVariableAtom] = useAtom(mpTargetVariableAtom)
  const [hyperparameters, setHyperparametersAtom] = useAtom(mpHyperparamsAtom)
  const [perAlgorithmHyperparameters, setPerAlgorithmHyperparametersAtom] =
    useAtom(mpPerAlgorithmHyperparamsAtom)
  const [lossFunction, setLossFunctionAtom] = useAtom(mpLossFunctionAtom)
  const [trainTestSplit, setTrainTestSplitAtom] = useAtom(mpTrainTestSplitAtom)
  const [seed, setSeedAtom] = useAtom(mpSeedAtom)
  const [nSplits, setNSplitsAtom] = useAtom(mpNSplitsAtom)
  const [acceptanceCriteria, setAcceptanceCriteriaAtom] = useAtom(
    mpAcceptanceCriteriaAtom,
  )
  const [autoRetrain, setAutoRetrainAtom] = useAtom(mpAutoRetrainAtom)
  const [warnSd, setWarnSdAtom] = useAtom(mpRetrainWarnSdAtom)
  const [criticalSd, setCriticalSdAtom] = useAtom(mpRetrainCriticalSdAtom)
  const [driftMonitor, setDriftMonitorAtom] = useAtom(mpDriftMonitorAtom)
  const trainState = useAtomValue(mpTrainStateAtom)
  // MODEL-IMPORT-005. On the upload path Step 1 also needs the model file.
  const path = useAtomValue(mpPathAtom)
  const importFile = useAtomValue(mpImportFileAtom)
  // MODEL-IMPORT-006-T04. A new version keeps its model's name and takes no new
  // model slot, so neither the name clash nor the model limit applies.
  const newVersion = useAtomValue(mpTargetModelAtom) !== null
  const clearImportDraft = useSetAtom(clearImportDraftAtom)
  const setTrainState = useSetAtom(mpTrainStateAtom)
  const setCreatedModelId = useSetAtom(mpCreatedModelIdAtom)
  const setSelectedMetrics = useSetAtom(mpSelectedMetricsAtom)
  const setServerDraftId = useSetAtom(mpServerDraftIdAtom)
  const setExtraVariants = useSetAtom(mpExtraVariantsAtom)

  const resetTraining = useCallback(() => {
    setTrainState({ status: 'idle', progress: 0 })
  }, [setTrainState])

  const canAdvance = useCallback(
    (step: number): boolean => {
      switch (step) {
        case 1:
          return (
            name.trim() !== '' &&
            workspaceId !== '' &&
            plantId !== '' &&
            equipmentId !== '' &&
            (newVersion || !nameConflict) &&
            (newVersion || modelLimitNote === null) &&
            selectedDataset !== null &&
            (path !== 'upload' || importFile !== null)
          )
        case 2:
          // Dataset Review configures nothing of its own — it only requires
          // that Step 1's own gate (dataset selected, above) already passed.
          return selectedDataset !== null
        case 3:
          return trainState.status === 'done'
        case 4:
          // Model Selection (MODEL-FLOW-013): same gate as case 3 by
          // design — canAdvance(3) already required trainState 'done' to
          // REACH this step, and re-checking it here is what stops a user
          // who went back and retriggered a training/sweep that then
          // FAILED from advancing past a step that's now showing a failed
          // run. What differs candidate-by-candidate (a sweep vs. a single
          // run, a selection vs. the metric's default) is Step 4's own
          // content, not this gate.
          return trainState.status === 'done'
        case 5:
          // Evaluation — configures nothing of its own, same as the old
          // (pre-MODEL-FLOW-013) case 4.
          return true
        case 6:
          return false
        default:
          return false
      }
    },
    [
      name,
      workspaceId,
      plantId,
      equipmentId,
      nameConflict,
      modelLimitNote,
      selectedDataset,
      trainState,
      path,
      importFile,
      newVersion,
    ],
  )

  const goTo = useCallback(
    (step: number) => {
      if (step < 1 || step > MP_TOTAL_STEPS) return
      if (step > highestUnlocked) return
      setCurrentStep(step)
    },
    [highestUnlocked, setCurrentStep],
  )

  const next = useCallback(() => {
    if (!canAdvance(currentStep)) return
    const target = Math.min(currentStep + 1, MP_TOTAL_STEPS)
    setCurrentStep(target)
    setHighestUnlocked(prev => Math.max(prev, target))
  }, [canAdvance, currentStep, setCurrentStep, setHighestUnlocked])

  const back = useCallback(() => {
    setCurrentStep(prev => Math.max(1, prev - 1))
  }, [setCurrentStep])

  // Picking a different dataset invalidates any training run + relocks step 3.
  const setSelectedDataset = useCallback(
    (dataset: SavedDataset | null) => {
      setSelectedDatasetAtom(dataset)
      setTargetVariableAtom([])
      resetTraining()
      setHighestUnlocked(prev => Math.min(prev, 1))
    },
    [
      setSelectedDatasetAtom,
      setTargetVariableAtom,
      resetTraining,
      setHighestUnlocked,
    ],
  )

  // MODEL-FLOW-014-T08: the per-field relock setters that used to live here
  // (setAlgorithm, setAlgorithms, setFindBestParams,
  // setFetchTagOverride, setTargetVariable, setHyperparameter,
  // setLossFunction, setTrainTestSplit, setSeed) are gone — Step 3 now
  // edits a local draft (`useRunConfigDraft`) and commits all nine fields
  // in one Apply via `useCommitRunConfig`, which performs the same
  // resetTraining + relock this file used to duplicate nine times.
  // `setAlgorithmAtom`/`setAlgorithmsAtom`/etc above stay: `resetPipeline`
  // below still writes them directly, and their VALUES (`algorithm`,
  // `algorithms`, …) are still read off this hook by `useRunConfigDraft`
  // as the committed snapshot.

  // Deploy step (Step 6) — last step, so no `highestUnlocked` relock.
  const setAutoRetrain = useCallback(
    (on: boolean) => setAutoRetrainAtom(on),
    [setAutoRetrainAtom],
  )
  // Enforce the 2-layer invariant: Layer 1 (warn) stays ≥0.5 SD below Layer 2.
  const setWarnSd = useCallback(
    (sd: number) => setWarnSdAtom(Math.min(sd, criticalSd - 0.5)),
    [setWarnSdAtom, criticalSd],
  )
  const setCriticalSd = useCallback(
    (sd: number) => setCriticalSdAtom(Math.max(sd, warnSd + 0.5)),
    [setCriticalSdAtom, warnSd],
  )
  const setDriftMonitor = useCallback(
    (on: boolean) => setDriftMonitorAtom(on),
    [setDriftMonitorAtom],
  )
  const resetPipeline = useCallback(() => {
    setSelectedDatasetAtom(null)
    setAlgorithmAtom('ols')
    setAlgorithmsAtom(['ols'])
    setFindBestParamsAtom(false)
    setTargetVariableAtom([])
    setHyperparametersAtom(defaultHyperparams('ols'))
    setPerAlgorithmHyperparametersAtom({})
    // MODEL-FLOW-019-T37. The comment that stood here described a divergence
    // and then reproduced it: it said 'rmse' diverged from the atom's own
    // default and resetWizardAtom's 'mse', then set 'rmse' anyway — leaving a
    // reader unable to tell whether a fix had been reverted or the note was
    // simply backwards. The divergence was real, and is now closed the other
    // way: 'mse' was never a `LOSS_OPTIONS` member and rendered an empty
    // control, so both store sites moved to 'rmse' and this one reads the
    // shared constant rather than a third copy of the literal.
    setLossFunctionAtom(DEFAULT_LOSS_FUNCTION)
    setTrainTestSplitAtom(80)
    setSeedAtom(undefined)
    setNSplitsAtom(undefined)
    setAcceptanceCriteriaAtom([])
    setTrainState({ status: 'idle', progress: 0 })
    setCreatedModelId('')
    setSelectedMetrics(['r2', 'rmse', 'sd'])
    setAutoRetrainAtom(false)
    setWarnSdAtom(1.5)
    setCriticalSdAtom(3.0)
    setDriftMonitorAtom(false)
    setHighestUnlocked(1)
    setCurrentStep(1)
    // Server-side ModelDraft id — fires on every workspace/plant change
    // (use-create-model.ts), so a draft keyed to the OLD workspace must
    // not survive; the next meaningful edit creates a fresh one.
    setServerDraftId(null)
    // The upload belongs to that dropped draft, so it goes too — but the
    // Train / Upload choice stays: picking a workspace or plant after
    // choosing Upload must not flip the wizard back to Train.
    clearImportDraft()
    // Added rows now always train (2026-10-14) — a workspace change must not
    // carry one model's rows into the next.
    setExtraVariants({})
  }, [
    setSelectedDatasetAtom,
    setAlgorithmAtom,
    setAlgorithmsAtom,
    setFindBestParamsAtom,
    setTargetVariableAtom,
    setHyperparametersAtom,
    setPerAlgorithmHyperparametersAtom,
    setLossFunctionAtom,
    setTrainTestSplitAtom,
    setSeedAtom,
    setNSplitsAtom,
    setAcceptanceCriteriaAtom,
    setTrainState,
    setCreatedModelId,
    setSelectedMetrics,
    setAutoRetrainAtom,
    setWarnSdAtom,
    setCriticalSdAtom,
    setDriftMonitorAtom,
    setHighestUnlocked,
    setCurrentStep,
    setServerDraftId,
    setExtraVariants,
    clearImportDraft,
  ])

  return {
    currentStep,
    highestUnlocked,
    nameConflict,
    modelLimitNote,
    selectedDataset,
    algorithm,
    algorithms,
    findBestParams,
    targetVariables,
    hyperparameters,
    perAlgorithmHyperparameters,
    lossFunction,
    trainTestSplit,
    seed,
    nSplits,
    acceptanceCriteria,
    autoRetrain,
    warnSd,
    criticalSd,
    driftMonitor,
    goTo,
    next,
    back,
    canAdvance,
    setSelectedDataset,
    setAutoRetrain,
    setWarnSd,
    setCriticalSd,
    setDriftMonitor,
    resetPipeline,
  }
}
