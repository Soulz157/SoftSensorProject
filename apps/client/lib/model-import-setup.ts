import type {
  ImportDatasetInput,
  ModelImportInfo,
  ModelInspection,
} from '@/services/model-import'
import type { ImportSetup } from '@/store/model-import'
import type { PresetDocument } from '@/lib/feature-preset'

/**
 * MODEL-IMPORT-005. Pure rules for the upload path's Step 1 form, kept out of
 * the component so they are tested on their own and the server's own checks
 * (duplicate tags, target among the inputs) are caught before a request.
 */

/** Add the tag if absent, remove it if present; order of the rest is kept. */
export function toggleTag(tags: readonly string[], tag: string): string[] {
  return tags.includes(tag) ? tags.filter(t => t !== tag) : [...tags, tag]
}

function parseLocal(value: string): number | null {
  if (!value) return null
  const ms = new Date(value).getTime()
  return Number.isNaN(ms) ? null : ms
}

/** Why the picked source/tags/range cannot be used yet, or null when they can. */
export function setupProblem(setup: ImportSetup): string | null {
  if (!setup.sourceId) return 'Pick a data source.'
  if (setup.featureTags.length === 0) return 'Pick at least one input tag.'
  if (!setup.targetTag) return 'Pick the lab tag the model predicts.'
  if (setup.featureTags.includes(setup.targetTag)) {
    return 'The lab tag cannot also be an input tag.'
  }
  const start = parseLocal(setup.start)
  const end = parseLocal(setup.end)
  if (start === null || end === null) return 'Pick the start and end time.'
  if (end <= start) return 'The end time must be after the start time.'
  return null
}

export function toDatasetInput(setup: ImportSetup): ImportDatasetInput {
  const start = parseLocal(setup.start)
  const end = parseLocal(setup.end)
  if (start === null || end === null) {
    throw new Error('toDatasetInput called with an incomplete time range')
  }
  return {
    sourceId: setup.sourceId,
    featureTags: setup.featureTags,
    targetTag: setup.targetTag,
    startTime: new Date(start).toISOString(),
    endTime: new Date(end).toISOString(),
  }
}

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

const pad = (n: number) => String(n).padStart(2, '0')

/** A local wall-clock `yyyy-MM-ddTHH:mm` stamp, the form the date pickers use. */
export function toStamp(date: Date): string {
  return (
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}` +
    `T${pad(date.getHours())}:${pad(date.getMinutes())}`
  )
}

/**
 * The span the calendar can page through for an uploaded model's data window:
 * back `years` years, up to now. A source has no readings from the future, so
 * a later day could only produce an empty fetch.
 */
export function pickableWindow(
  now: Date,
  years = 10,
): { min: string; max: string } {
  const earliest = new Date(now)
  earliest.setFullYear(now.getFullYear() - years)
  return { min: toStamp(earliest), max: toStamp(now) }
}

/**
 * Move the tag at `index` one place up (`-1`) or down (`+1`). Out of range is a
 * no-op that returns the same order, so a button at either end does nothing.
 */
export function moveTag(
  tags: readonly string[],
  index: number,
  delta: -1 | 1,
): string[] {
  const to = index + delta
  if (index < 0 || index >= tags.length || to < 0 || to >= tags.length) {
    return [...tags]
  }
  const next = [...tags]
  const [moved] = next.splice(index, 1)
  if (moved !== undefined) next.splice(to, 0, moved)
  return next
}

/**
 * Tag names pasted from wherever the model's author kept them: one per line, or
 * separated by commas, semicolons or tabs. Blank entries and repeats are
 * dropped (first occurrence wins, so the order given is kept), and so is the
 * lab tag, which can never be an input.
 */
export function parseTagList(text: string, targetTag = ''): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const raw of text.split(/[\n\r,;\t]+/)) {
    const name = raw.trim()
    if (!name || name === targetTag || seen.has(name)) continue
    seen.add(name)
    out.push(name)
  }
  return out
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

/** A tag the source returned for a queried name, as `useTagResolution` reports it. */
export interface ResolvedTag {
  actualName: string | null
}

export interface InputMatch {
  /** Model inputs found in the source under exactly the same name, in model order. */
  matched: string[]
  /** Found only with different letter case. Unusable: the dataset column takes
   *  the source's spelling, and the model checks names exactly. */
  caseOnly: { model: string; source: string }[]
  /** Not in the source at all. */
  missing: string[]
}

/**
 * Line the model's input names up against what the source has. Only an EXACT
 * name counts: the fetched column is named as the source spells it, and the
 * Step 3 check compares names exactly, so `tag_a` against `TAG_A` would be
 * refused there.
 */
export function matchModelInputs(
  names: readonly string[],
  resolved: ReadonlyMap<string, ResolvedTag>,
): InputMatch {
  const out: InputMatch = { matched: [], caseOnly: [], missing: [] }
  for (const name of names) {
    const hit = resolved.get(name)
    const actual = hit?.actualName ?? (hit ? name : null)
    if (actual === null) out.missing.push(name)
    else if (actual === name) out.matched.push(name)
    else out.caseOnly.push({ model: name, source: actual })
  }
  return out
}

export interface PresetInputs {
  /** Raw PI tags the preset reads, in its own order, without the lab tag. */
  featureTags: string[]
  /** The lab tag the preset predicts. */
  targetTag: string
  /** Engineered features the preset defines. An uploaded model is given raw
   *  tags only, so these are NOT computed for it. */
  equationCount: number
}

/**
 * MODEL-IMPORT-005. What a feature preset means for an uploaded model: the raw
 * tags it reads and the lab tag it predicts. Every feature contributes its base
 * tags (a raw-tag feature is its own tag; an equation reads several), deduped in
 * the preset's order, so a model trained on the preset's raw tags gets them in
 * the order the preset lists them.
 */
export function presetInputs(doc: PresetDocument): PresetInputs {
  const seen = new Set<string>()
  const featureTags: string[] = []
  const add = (tag: string) => {
    if (!tag || tag === doc.target_y || seen.has(tag)) return
    seen.add(tag)
    featureTags.push(tag)
  }
  for (const feature of doc.features) {
    for (const tag of feature.required_base_tags) add(tag)
  }
  // Any base tag only listed in the union (older documents) still counts.
  for (const tag of doc.required_base_tags) add(tag)
  return {
    featureTags,
    targetTag: doc.target_y,
    equationCount: doc.features.filter(f => f.type === 'equation').length,
  }
}

/** The algorithm a model uploaded from outside the platform carries. Mirrors
 *  the backend's and the trainer's `IMPORTED_ALGORITHM`. */
export const IMPORTED_ALGORITHM = 'imported'

/** Whether a model was uploaded rather than trained here. Takes a plain
 *  string so the trained-algorithm union does not have to list it. */
export function isImportedAlgorithm(algorithm: string | null | undefined) {
  return algorithm === IMPORTED_ALGORITHM
}
