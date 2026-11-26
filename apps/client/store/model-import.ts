import { atom } from 'jotai'
import type { ModelImportInfo, ReferenceFile } from '@/services/model-import'
import type { ReferenceSummary } from '@/lib/model-import-reference'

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

/** What the user picked for the uploaded model: where its live inputs come
 *  from, and the tags its reference file names. */
export interface ImportSetup {
  sourceId: string
  /** Model inputs, as the reference file lists them. */
  featureTags: string[]
  /** The lab measurement the model predicts. */
  targetTag: string
}

export const EMPTY_IMPORT_SETUP: ImportSetup = {
  sourceId: '',
  featureTags: [],
  targetTag: '',
}

/**
 * MODEL-IMPORT-007. The reference file picked in Step 1, parsed. Held until
 * the import dataset is built from it; only the summary is read after that.
 */
export interface ImportReference {
  reference: ReferenceFile
  summary: ReferenceSummary
}

export const mpImportReferenceAtom = atom<ImportReference | null>(null)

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

/**
 * The upload picks that belong to ONE server draft: the file, the reference
 * file, the source and tags, the check run. Cleared when that draft is
 * dropped (a workspace or plant change), while the user's choice of path —
 * Train or Upload — and a new-version target are kept: changing where the
 * model lives is not a change of how it is made.
 */
export const clearImportDraftAtom = atom(null, (_get, set) => {
  set(mpImportSetupAtom, EMPTY_IMPORT_SETUP)
  set(mpImportReferenceAtom, null)
  set(mpImportFileAtom, null)
  set(mpImportRunIdAtom, null)
})

/** Clears the whole upload path — used by the wizard reset and on a path switch. */
export const resetModelImportAtom = atom(null, (_get, set) => {
  set(mpPathAtom, 'train')
  set(mpImportSetupAtom, EMPTY_IMPORT_SETUP)
  set(mpImportReferenceAtom, null)
  set(mpImportFileAtom, null)
  set(mpImportRunIdAtom, null)
  set(mpTargetModelAtom, null)
})
