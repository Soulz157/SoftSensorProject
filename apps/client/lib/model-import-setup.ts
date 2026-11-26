import type { ModelImportInfo, ModelInspection } from '@/services/model-import'

/**
 * MODEL-IMPORT-005. Pure rules for the upload path, kept out of the components
 * so they are tested on their own. The reference file's own rules are in
 * `lib/model-import-reference.ts`.
 */

/** Bytes as a short human string, for the file row. */
export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

/**
 * Why an uploaded model cannot be DEPLOYED yet, or null when it can.
 *
 * Saving is allowed as soon as the model is scored; going live is not: loading
 * an uploaded file runs its author's code, so an administrator approves it first
 * and the platform refuses to hand it to serving before then. Stated here so the
 * user is not offered a deploy that would only be refused.
 */
export function deployBlockReason(file: ModelImportInfo | null): string | null {
  if (!file) return 'No model file is attached to this draft.'
  if (file.approvedAt) return null
  return 'An administrator has to approve this file before it can go live. You can save the model now and deploy it once it is approved.'
}

/**
 * What the platform knows about the inputs an uploaded model expects.
 *
 * - `names`: it recorded its column names. The platform puts the picked tags in
 *   the model's own order, so the user's order does not matter.
 * - `count`: it was fitted on a plain array, so only the number is known and
 *   the order the user gives is the order the model gets.
 * - `unknown`: not inspected (yet), or the inspection could not read the file.
 */
export type InputKnowledge =
  | { kind: 'names'; names: string[] }
  | { kind: 'count'; count: number }
  | { kind: 'unknown' }

export function inputKnowledge(
  inspection: ModelInspection | null | undefined,
): InputKnowledge {
  if (!inspection || inspection.status !== 'DONE') return { kind: 'unknown' }
  if (inspection.inputNames && inspection.inputNames.length > 0) {
    return { kind: 'names', names: inspection.inputNames }
  }
  if (inspection.inputCount !== null && inspection.inputCount > 0) {
    return { kind: 'count', count: inspection.inputCount }
  }
  return { kind: 'unknown' }
}

/** The algorithm a model uploaded from outside the platform carries. Mirrors
 *  the backend's and the trainer's `IMPORTED_ALGORITHM`. */
export const IMPORTED_ALGORITHM = 'imported'

/** Whether a model was uploaded rather than trained here. Takes a plain
 *  string so the trained-algorithm union does not have to list it. */
export function isImportedAlgorithm(algorithm: string | null | undefined) {
  return algorithm === IMPORTED_ALGORITHM
}
