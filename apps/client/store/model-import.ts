import { atom } from 'jotai'
import type { ModelImportInfo } from '@/services/model-import'

/**
 * MODEL-IMPORT-005. Client state of the "Upload a model" path in Create Model.
 *
 * Kept apart from `store/model-pipeline.ts` so the trained-model path reads
 * none of it: with `mpPathAtom === 'train'` (the default) nothing here has any
 * effect, which is how the existing flow stays unchanged.
 */

/** Which way into the flow the user chose in Step 1. */
export type ModelPath = 'train' | 'upload'

export const mpPathAtom = atom<ModelPath>('train')

/** What the user picked for the uploaded model: where its inputs come from. */
export interface ImportSetup {
  sourceId: string
  /** Model inputs, in the order the user listed them. */
  featureTags: string[]
  /** The lab measurement the model predicts. */
  targetTag: string
  /** `datetime-local` values (local time, no zone). */
  start: string
  end: string
}

export const EMPTY_IMPORT_SETUP: ImportSetup = {
  sourceId: '',
  featureTags: [],
  targetTag: '',
  start: '',
  end: '',
}

export const mpImportSetupAtom = atom<ImportSetup>(EMPTY_IMPORT_SETUP)

/** The uploaded file as the server holds it, or null before one is uploaded. */
export const mpImportFileAtom = atom<ModelImportInfo | null>(null)

/** Run id of the sandbox check that is scoring the upload, if started. */
export const mpImportRunIdAtom = atom<string | null>(null)

/**
 * MODEL-IMPORT-006-T04. The uploaded model this wizard run adds a NEW VERSION
 * to, or null for a new model. Set only by the "Upload a new version" entry.
 */
export interface TargetModel {
  id: string
  name: string
}

export const mpTargetModelAtom = atom<TargetModel | null>(null)

/** Clears the whole upload path — used by the wizard reset and on a path switch. */
export const resetModelImportAtom = atom(null, (_get, set) => {
  set(mpPathAtom, 'train')
  set(mpImportSetupAtom, EMPTY_IMPORT_SETUP)
  set(mpImportFileAtom, null)
  set(mpImportRunIdAtom, null)
  set(mpTargetModelAtom, null)
})
