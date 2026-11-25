'use client'

import { useEffect, useRef, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { useSetAtom } from 'jotai'
import { toast } from 'sonner'
import { getModelById } from '@/services/model'
import { datasetService } from '@/services/dataset'
import { useModelDraftResume } from '@/hooks/model/use-model-draft-resume'
import { readModelConfig, configTargets } from '@/lib/model-config'
import { METRIC_KEYS, type MetricKey } from '@/lib/model-metrics'
import { normaliseLossFunction } from '@/lib/training-config'
import {
  NEW_DATASET_PARAM,
  clearModelCreateHandoff,
  consumeModelCreateHandoff,
} from '@/lib/model-create-handoff'
import type { AIModel } from '@/types'
import {
  resetWizardAtom,
  mpModeAtom,
  mpEditModelIdAtom,
  mpNameAtom,
  mpDescriptionAtom,
  mpWorkspaceIdAtom,
  mpPlantIdAtom,
  mpEquipmentIdAtom,
  mpSelectedDatasetAtom,
  mpAlgorithmAtom,
  mpAlgorithmsAtom,
  mpFindBestParamsAtom,
  mpTargetVariableAtom,
  mpHyperparamsAtom,
  mpLossFunctionAtom,
  mpTrainTestSplitAtom,
  mpSelectedMetricsAtom,
  mpTrainStateAtom,
  mpCurrentStepAtom,
  mpHighestUnlockedAtom,
  mpAutoRetrainAtom,
  mpRetrainWarnSdAtom,
  mpRetrainCriticalSdAtom,
  mpDriftMonitorAtom,
  MP_TOTAL_STEPS,
  type WizardMode,
} from '@/store/model-pipeline'
import { mpPathAtom, mpTargetModelAtom } from '@/store/model-import'

export interface UseModelWizardModeResult {
  mode: WizardMode
  modelName: string
  loading: boolean
}

/**
 * Decides create vs. edit on wizard mount from the URL (`?mode=edit&modelId=…&
 * workspaceId=…`). Edit fetches the model and hydrates every phase atom (Phase-1
 * metadata + Phase 2–4 config + a rebuilt raw dataset so charts/metrics render);
 * create dispatches a full reset so no state leaks from a prior session. Runs
 * exactly once per mount.
 *
 * A third entry, `?draftId=…` (MODEL-FLOW-010-T08), resumes an unfinished
 * server-side `ModelDraft` — the way back after leaving the wizard to edit a
 * dataset. It is a CREATE-mode continuation, not a mode of its own: no `Model`
 * row exists yet, so nothing about the commit path changes. Restore is
 * deliberately PARTIAL, because the row is: `ModelDraft` has no description,
 * no `algorithms[]`, no loss function, no selected metrics and no deploy
 * config, so those come back at their defaults and the toast says so rather
 * than implying parity.
 */
export function useModelWizardMode(): UseModelWizardModeResult {
  const params = useSearchParams()
  const router = useRouter()

  const reset = useSetAtom(resetWizardAtom)
  const setMode = useSetAtom(mpModeAtom)
  const setEditModelId = useSetAtom(mpEditModelIdAtom)
  const setName = useSetAtom(mpNameAtom)
  const setDescription = useSetAtom(mpDescriptionAtom)
  const setWorkspaceId = useSetAtom(mpWorkspaceIdAtom)
  const setPlantId = useSetAtom(mpPlantIdAtom)
  const setEquipmentId = useSetAtom(mpEquipmentIdAtom)
  const setSelectedDataset = useSetAtom(mpSelectedDatasetAtom)
  const setAlgorithm = useSetAtom(mpAlgorithmAtom)
  const setAlgorithms = useSetAtom(mpAlgorithmsAtom)
  const setFindBestParams = useSetAtom(mpFindBestParamsAtom)
  const setTargetVariable = useSetAtom(mpTargetVariableAtom)
  const setHyperparams = useSetAtom(mpHyperparamsAtom)
  const setLossFunction = useSetAtom(mpLossFunctionAtom)
  const setTrainTestSplit = useSetAtom(mpTrainTestSplitAtom)
  const setSelectedMetrics = useSetAtom(mpSelectedMetricsAtom)
  const setTrainState = useSetAtom(mpTrainStateAtom)
  const setCurrentStep = useSetAtom(mpCurrentStepAtom)
  const setHighestUnlocked = useSetAtom(mpHighestUnlockedAtom)
  const setAutoRetrain = useSetAtom(mpAutoRetrainAtom)
  const setWarnSd = useSetAtom(mpRetrainWarnSdAtom)
  const setCriticalSd = useSetAtom(mpRetrainCriticalSdAtom)
  const setDriftMonitor = useSetAtom(mpDriftMonitorAtom)
  const setPath = useSetAtom(mpPathAtom)
  const setTargetModel = useSetAtom(mpTargetModelAtom)

  const { resume } = useModelDraftResume()

  // The mount effect below branches on the URL once; its opening state is
  // read from the same URL here, so the effect never sets it synchronously.
  const isEditUrl =
    params.get('mode') === 'edit' &&
    !!params.get('modelId') &&
    !!params.get('workspaceId')
  const [mode] = useState<WizardMode>(() => (isEditUrl ? 'edit' : 'create'))
  const [modelName, setModelName] = useState('')
  const [loading, setLoading] = useState(
    () => isEditUrl || !!params.get('draftId') || !!params.get('newVersionOf'),
  )
  const ranRef = useRef(false)

  useEffect(() => {
    if (ranRef.current) return
    ranRef.current = true

    const urlMode = params.get('mode')
    const modelId = params.get('modelId')
    const workspaceId = params.get('workspaceId')
    const draftId = params.get('draftId')

    if (urlMode !== 'edit' || !modelId || !workspaceId) {
      // MODEL-IMPORT-006-T04. "Upload a new version" on an uploaded model's
      // page: the upload path, fixed to that model's name and place. Saving
      // adds the next version to it instead of creating a model.
      const newVersionOf = params.get('newVersionOf')
      if (newVersionOf && workspaceId && !draftId) {
        reset()
        getModelById(workspaceId, newVersionOf)
          .then(model => {
            if (!model) {
              toast.error('Model not found')
              router.push('/models/views')
              return
            }
            setPath('upload')
            setTargetModel({ id: model.id, name: model.name })
            setName(model.name)
            setWorkspaceId(model.workspaceId)
            setPlantId(model.nodes?.planId ?? '')
            setEquipmentId(model.nodesId ?? '')
            setModelName(model.name)
          })
          .catch(() => {
            toast.error('Failed to load the model')
            router.push('/models/views')
          })
          .finally(() => setLoading(false))
        return
      }
      if (draftId) {
        // `resume` resets the wizard itself before hydrating, so the plain
        // create branch below is the only one that needs its own reset.
        // Unlike the in-wizard Resume button, a bad id in the URL leaves the
        // user on an empty wizard they did not ask for — send them back.
        void resume(draftId)
          .then(ok => {
            if (!ok) router.push('/models/views')
          })
          .finally(() => setLoading(false))
      } else {
        reset()
        const newDatasetId = params.get(NEW_DATASET_PARAM)
        if (newDatasetId) {
          restoreAfterDatasetCreate(newDatasetId)
        } else {
          // A plain visit means any Step 1 → Data Studio trip was abandoned;
          // a stale intent would otherwise bounce an unrelated later save.
          clearModelCreateHandoff()
        }
      }
      return
    }

    // MODEL-FLOW-032. Back from Data Studio's Save: put Step 1 back the way
    // it was left and select the dataset just made. Raw atom setters, as in
    // every hydration here — `reset()` above already left the training
    // config at its defaults, so the nav hook's cascade has nothing to do.
    function restoreAfterDatasetCreate(datasetId: string) {
      const stepOne = consumeModelCreateHandoff()
      if (stepOne) {
        setName(stepOne.name)
        setDescription(stepOne.description)
        setWorkspaceId(stepOne.workspaceId)
        setPlantId(stepOne.plantId)
        setEquipmentId(stepOne.nodeId)
      }
      // The Step 1 values are consumed now, so a refresh must not re-run a
      // restore that would come back half-empty.
      router.replace('/models/create')

      datasetService
        .get(datasetId)
        .then(res => {
          const dataset = res.data
          // The dialog locks the workspace, so a mismatch means the dataset
          // was not the one this trip made — never select it silently.
          if (stepOne && dataset.workspaceId !== stepOne.workspaceId) {
            toast.warning(
              `“${dataset.name}” was saved to a different workspace, so it was not selected.`,
            )
            return
          }
          if (!stepOne) setWorkspaceId(dataset.workspaceId)
          setSelectedDataset(dataset)
          toast.success(`Dataset “${dataset.name}” created and selected`)
        })
        .catch(() =>
          toast.error(
            'Your new dataset could not be loaded — select it from the list.',
          ),
        )
    }

    const hydrate = (model: AIModel) => {
      setMode('edit')
      setEditModelId(model.id)
      setName(model.name)
      setWorkspaceId(model.workspaceId)
      setPlantId(model.nodes?.planId ?? '')
      setEquipmentId(model.nodesId ?? '')

      const config = readModelConfig(model)
      if (config) {
        setDescription(config.description ?? '')
        setAlgorithm(config.algorithm)
        setAlgorithms(config.algorithms ?? [config.algorithm])
        setFindBestParams(config.findBestParams ?? false)
        setTargetVariable(configTargets(config))
        setHyperparams(config.hyperparameters)
        // MODEL-FLOW-019-T37. Was `?? 'mse'` — see `use-model-preset`'s twin
        // of this line. Opening an existing model for EDIT hit the same blank
        // control, which is the worse of the two cases: a reader is looking at
        // a model saved with a recorded preference and sees no value at all.
        setLossFunction(normaliseLossFunction(config.lossFunction))
        setTrainTestSplit(config.trainTestSplit ?? 80)
        setSelectedMetrics(
          config.selectedMetrics ?? ([...METRIC_KEYS] as MetricKey[]),
        )

        // Deploy step (Step 6) — fall back to defaults for legacy configs.
        const deploy = config.deployment
        setAutoRetrain(deploy?.autoRetrain ?? false)
        setWarnSd(deploy?.warnSd ?? 2)
        setCriticalSd(deploy?.criticalSd ?? 3.0)
        setDriftMonitor(deploy?.driftMonitor ?? false)

        const datasetId = config.datasetId || model.datasetId
        if (datasetId) {
          datasetService
            .get(datasetId)
            .then(res => {
              setSelectedDataset(res.data)
              setTrainState({ status: 'done', progress: 100 })
              setHighestUnlocked(MP_TOTAL_STEPS)
            })
            .catch(() => setSelectedDataset(null))
        }
      }

      setCurrentStep(1)
      setModelName(model.name)
    }

    // Clear any leaked state first so a config-less (legacy) model never shows
    // a prior session's tags/fill rules.
    reset()
    getModelById(workspaceId, modelId)
      .then(model => {
        if (!model) {
          toast.error('Model not found')
          router.push('/models/views')
          return
        }
        hydrate(model)
      })
      .catch(() => {
        toast.error('Failed to load model for editing')
        router.push('/models/views')
      })
      .finally(() => setLoading(false))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  return { mode, modelName, loading }
}
