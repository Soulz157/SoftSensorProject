'use client'

import { useCallback, useState } from 'react'
import { useAtom, useAtomValue, useSetAtom } from 'jotai'
import { datasetService } from '@/services/dataset'
import {
  hasModelFileExtension,
  modelImportService,
  type ModelImportInfo,
} from '@/services/model-import'
import {
  EMPTY_IMPORT_SETUP,
  mpImportFileAtom,
  mpImportRunIdAtom,
  mpImportSetupAtom,
  mpPathAtom,
  type ImportSetup,
  type ModelPath,
} from '@/store/model-import'
import {
  mpSelectedDatasetAtom,
  mpTargetVariableAtom,
} from '@/store/model-pipeline'
import type { SavedDataset } from '@/store/datasets'
import { setupProblem, toDatasetInput } from '@/lib/model-import-setup'
import { useModelDraftSync } from './use-model-draft-sync'

export type ImportBusy = 'upload' | 'dataset' | null

export interface UseModelImportResult {
  path: ModelPath
  setup: ImportSetup
  file: ModelImportInfo | null
  /** Why the picked source/tags/range cannot be used yet, or null. */
  problem: string | null
  busy: ImportBusy
  error: string | null
  /** The raw dataset for the picked source/tags is built and selected. */
  datasetReady: boolean
  choosePath: (path: ModelPath) => void
  updateSetup: (patch: Partial<ImportSetup>) => void
  uploadFile: (file: File) => Promise<void>
  prepareDataset: () => Promise<void>
}

function message(err: unknown, fallback: string): string {
  return err instanceof Error && err.message ? err.message : fallback
}

/**
 * MODEL-IMPORT-005. Step 1 of the "Upload a model" path: the file, and the
 * source + tags the model is scored on.
 *
 * Both server calls hang off the ModelDraft, which this creates on first need
 * (the same `ensureDraftId` Start Training uses) — and neither creates a Model
 * row. Building the dataset selects it exactly as picking one does on the train
 * path, so Dataset Review, Step 3's gates and the draft sync read it unchanged.
 *
 * `onDatasetChosen` is the wizard nav's `setSelectedDataset`, passed in so the
 * usual "a different dataset invalidates any run" relock applies here too.
 */
export function useModelImport(
  onDatasetChosen: (dataset: SavedDataset | null) => void,
): UseModelImportResult {
  const [path, setPath] = useAtom(mpPathAtom)
  const [setup, setSetup] = useAtom(mpImportSetupAtom)
  const [file, setFile] = useAtom(mpImportFileAtom)
  const setRunId = useSetAtom(mpImportRunIdAtom)
  const selectedDataset = useAtomValue(mpSelectedDatasetAtom)
  const setTargets = useSetAtom(mpTargetVariableAtom)
  const { ensureDraftId } = useModelDraftSync({ autoSync: false })

  const [busy, setBusy] = useState<ImportBusy>(null)
  const [error, setError] = useState<string | null>(null)

  const problem = setupProblem(setup)

  const choosePath = useCallback(
    (next: ModelPath) => {
      if (next === path) return
      setPath(next)
      setError(null)
      // The two paths do not share a dataset or a run: whatever the other one
      // selected must not carry over into this one.
      onDatasetChosen(null)
      setTargets([])
      setSetup(EMPTY_IMPORT_SETUP)
      setFile(null)
      setRunId(null)
    },
    [path, setPath, onDatasetChosen, setTargets, setSetup, setFile, setRunId],
  )

  const updateSetup = useCallback(
    (patch: Partial<ImportSetup>) => {
      setSetup(prev => ({ ...prev, ...patch }))
      // The dataset was built from the OLD source/tags: it no longer matches.
      if (selectedDataset) {
        onDatasetChosen(null)
        setTargets([])
      }
    },
    [setSetup, selectedDataset, onDatasetChosen, setTargets],
  )

  const uploadFile = useCallback(
    async (picked: File) => {
      setError(null)
      if (!hasModelFileExtension(picked.name)) {
        setError('Upload a .joblib or .pkl file.')
        return
      }
      setBusy('upload')
      try {
        const draftId = await ensureDraftId()
        if (!draftId) {
          setError('Choose the workspace first.')
          return
        }
        const res = await modelImportService.upload(draftId, picked)
        setFile(res.data)
        setRunId(null)
      } catch (err) {
        setError(message(err, 'Could not upload the model file.'))
      } finally {
        setBusy(null)
      }
    },
    [ensureDraftId, setFile, setRunId],
  )

  const prepareDataset = useCallback(async () => {
    const blocked = setupProblem(setup)
    if (blocked) {
      setError(blocked)
      return
    }
    setError(null)
    setBusy('dataset')
    try {
      const draftId = await ensureDraftId()
      if (!draftId) {
        setError('Choose the workspace first.')
        return
      }
      const built = await modelImportService.createDataset(
        draftId,
        toDatasetInput(setup),
      )
      const saved = await datasetService.get(built.data.datasetId)
      onDatasetChosen(saved.data)
      setTargets([setup.targetTag])
    } catch (err) {
      setError(message(err, 'Could not fetch the data for these tags.'))
    } finally {
      setBusy(null)
    }
  }, [setup, ensureDraftId, onDatasetChosen, setTargets])

  return {
    path,
    setup,
    file,
    problem,
    busy,
    error,
    datasetReady: selectedDataset !== null && path === 'upload',
    choosePath,
    updateSetup,
    uploadFile,
    prepareDataset,
  }
}
