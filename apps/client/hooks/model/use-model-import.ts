'use client'

import { useCallback, useState } from 'react'
import { useAtom, useAtomValue, useSetAtom } from 'jotai'
import { datasetService } from '@/services/dataset'
import { withFormulas, type FormulaDraft } from '@/lib/import-formulas'
import {
  hasModelFileExtension,
  modelImportService,
  type ModelImportInfo,
} from '@/services/model-import'
import {
  EMPTY_IMPORT_SETUP,
  mpImportFileAtom,
  mpImportReferenceAtom,
  mpImportRunIdAtom,
  mpImportSetupAtom,
  mpPathAtom,
  type ImportReference,
  type ImportSetup,
  type ModelPath,
} from '@/store/model-import'
import {
  mpSelectedDatasetAtom,
  mpTargetVariableAtom,
} from '@/store/model-pipeline'
import type { SavedDataset } from '@/store/datasets'
import {
  parseReferenceText,
  referenceFromForm,
  withCheckPeriod,
  type PendingCheckPeriod,
  REFERENCE_MAX_BYTES,
  type ParsedReference,
  type ReferenceForm,
} from '@/lib/model-import-reference'
import { formatBytes } from '@/lib/model-import-setup'
import { useModelDraftSync } from './use-model-draft-sync'

export type ImportBusy = 'upload' | 'dataset' | null

export interface UseModelImportResult {
  path: ModelPath
  setup: ImportSetup
  file: ModelImportInfo | null
  /** The parsed reference file, or null before one is picked. */
  reference: ImportReference | null
  /** Why the picked source/reference cannot be used yet, or null. */
  problem: string | null
  busy: ImportBusy
  error: string | null
  /** The import dataset for the picked reference is built and selected. */
  datasetReady: boolean
  choosePath: (path: ModelPath) => void
  updateSetup: (patch: Partial<ImportSetup>) => void
  uploadFile: (file: File) => Promise<void>
  /** Read a reference JSON file. Nothing is sent until `prepareDataset`. */
  loadReference: (file: File) => Promise<void>
  /** MODEL-IMPORT-012. The same fields typed on the page instead of a file.
   *  True when they hold up. Nothing is sent until `prepareDataset`. */
  applyForm: (form: ReferenceForm) => boolean
  /** MODEL-IMPORT-018. The reference with these calculated inputs as
   *  formula steps. True when it holds up. Nothing is sent. */
  setFormulas: (drafts: FormulaDraft[]) => boolean
  /** MODEL-IMPORT-023. A reference file with no period, waiting for one. */
  pendingPeriod: PendingCheckPeriod | null
  /** Add the picked check period to it. True when it then holds up. */
  applyCheckPeriod: (start: string, end: string, interval: string) => boolean
  prepareDataset: () => Promise<void>
}

/** MODEL-IMPORT-007. Why Step 1 cannot build the import dataset yet. */
export function importSetupProblem(
  setup: ImportSetup,
  reference: ImportReference | null,
): string | null {
  if (!setup.sourceId) return 'Pick a data source.'
  if (!reference) return "Choose the model's reference file (.json)."
  return null
}

function message(err: unknown, fallback: string): string {
  return err instanceof Error && err.message ? err.message : fallback
}

/**
 * MODEL-IMPORT-005/007. Step 1 of the "Upload a model" path: the file, the
 * source its live inputs come from, and its reference file — the tags, the
 * readings it is scored on and the metrics its trainer reported. Nothing is
 * fetched: the import dataset is built from the reference file's rows.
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
  const [reference, setReference] = useAtom(mpImportReferenceAtom)
  const setRunId = useSetAtom(mpImportRunIdAtom)
  const selectedDataset = useAtomValue(mpSelectedDatasetAtom)
  const setTargets = useSetAtom(mpTargetVariableAtom)
  const { ensureDraftId } = useModelDraftSync({ autoSync: false })

  const [busy, setBusy] = useState<ImportBusy>(null)
  const [error, setError] = useState<string | null>(null)
  // MODEL-IMPORT-023. A reference file waiting for the user's check period.
  const [pendingPeriod, setPendingPeriod] = useState<PendingCheckPeriod | null>(
    null,
  )

  const problem = importSetupProblem(setup, reference)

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
      setReference(null)
      setPendingPeriod(null)
      setFile(null)
      setRunId(null)
    },
    [
      path,
      setPath,
      onDatasetChosen,
      setTargets,
      setSetup,
      setReference,
      setFile,
      setRunId,
    ],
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

  /** A checked reference (from a file or the form) becomes the draft's. */
  const adopt = useCallback(
    (parsed: ParsedReference): boolean => {
      if (!parsed.ok) {
        if (parsed.needsPeriod) {
          // Not an error: the page asks for the check period.
          setPendingPeriod(parsed.needsPeriod)
          setReference(null)
          return false
        }
        setError(parsed.error)
        return false
      }
      setPendingPeriod(null)
      setReference({ reference: parsed.reference, summary: parsed.summary })
      // The tags are the reference's; a dataset built from another one no
      // longer matches.
      updateSetup({
        featureTags: parsed.summary.inputs,
        targetTag: parsed.summary.target,
      })
      return true
    },
    [setReference, updateSetup],
  )

  const loadReference = useCallback(
    async (picked: File) => {
      setError(null)
      setPendingPeriod(null)
      if (!picked.name.toLowerCase().endsWith('.json')) {
        setError('Choose a .json reference file.')
        return
      }
      if (picked.size > REFERENCE_MAX_BYTES) {
        setError(
          `The reference file is ${formatBytes(picked.size)}; the limit is ${formatBytes(REFERENCE_MAX_BYTES)}. Keep fewer rows (the evaluation set is enough).`,
        )
        return
      }
      adopt(parseReferenceText(await picked.text(), picked.name))
    },
    [adopt],
  )

  const applyForm = useCallback(
    (form: ReferenceForm) => {
      setError(null)
      return adopt(referenceFromForm(form))
    },
    [adopt],
  )

  const applyCheckPeriod = useCallback(
    (start: string, end: string, interval: string) => {
      setError(null)
      if (!pendingPeriod) return false
      return adopt(withCheckPeriod(pendingPeriod, start, end, interval))
    },
    [adopt, pendingPeriod],
  )

  const setFormulas = useCallback(
    (drafts: FormulaDraft[]) => {
      setError(null)
      if (!reference) return false
      return adopt(
        withFormulas(reference.reference, reference.summary.fileName, drafts),
      )
    },
    [adopt, reference],
  )

  const prepareDataset = useCallback(async () => {
    const blocked = importSetupProblem(setup, reference)
    if (blocked || !reference) {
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
      const built = await modelImportService.createFromReference(draftId, {
        sourceId: setup.sourceId,
        reference: reference.reference,
      })
      const saved = await datasetService.get(built.data.datasetId)
      onDatasetChosen(saved.data)
      setTargets([reference.summary.target])
    } catch (err) {
      setError(message(err, 'Could not use this reference file.'))
    } finally {
      setBusy(null)
    }
  }, [setup, reference, ensureDraftId, onDatasetChosen, setTargets])

  return {
    path,
    setup,
    file,
    reference,
    problem,
    busy,
    error,
    datasetReady: selectedDataset !== null && path === 'upload',
    choosePath,
    updateSetup,
    uploadFile,
    loadReference,
    applyForm,
    setFormulas,
    prepareDataset,
    pendingPeriod,
    applyCheckPeriod,
  }
}
