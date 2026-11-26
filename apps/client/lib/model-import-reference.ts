import type { InputKnowledge } from '@/lib/model-import-setup'
import type { ReferenceFile, ReferenceMetrics } from '@/services/model-import'

/**
 * MODEL-IMPORT-007. The reference file that comes with an uploaded model, read
 * in the browser so its problems show before anything is sent. The server
 * checks the same rules again (apps/backend/src/lib/model-import-reference.ts
 * and the DTO's zod schema) — keep them in step, and in step with
 * docs/model-import-reference.schema.json.
 */

export const REFERENCE_SCHEMA_VERSION = 1
export const REFERENCE_MAX_ROWS = 200_000
export const REFERENCE_TIMESTAMP_KEY = 'timestamp'
/** The check scores at least this many rows with a lab value. */
export const REFERENCE_MIN_LABELLED_ROWS = 30
/** The API takes request bodies up to 50 MB; leave room for the envelope. */
export const REFERENCE_MAX_BYTES = 45 * 1024 * 1024
/** The metrics every reference file must report. Others are kept as given. */
export const REQUIRED_METRICS = ['r2', 'rmse', 'mae'] as const

/** What the file says, for the summary card and Step 3. */
export interface ReferenceSummary {
  fileName: string
  inputs: string[]
  target: string
  rowCount: number
  /** Rows with a number for the target: the ones the check scores. */
  labelledCount: number
  metrics: ReferenceMetrics
}

export type ParsedReference =
  | { ok: true; reference: ReferenceFile; summary: ReferenceSummary }
  | { ok: false; error: string }

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

const isFiniteNumber = (v: unknown): v is number =>
  typeof v === 'number' && Number.isFinite(v)

const bad = (error: string): ParsedReference => ({ ok: false, error })

/** Read the text of a reference file. Never throws. */
export function parseReferenceText(
  text: string,
  fileName: string,
): ParsedReference {
  let doc: unknown
  try {
    doc = JSON.parse(text)
  } catch {
    return bad('The file is not valid JSON.')
  }
  if (!isRecord(doc)) return bad('The file must be one JSON object.')

  if (doc.schemaVersion !== REFERENCE_SCHEMA_VERSION) {
    return bad(`"schemaVersion" must be ${REFERENCE_SCHEMA_VERSION}.`)
  }
  const target = typeof doc.target === 'string' ? doc.target.trim() : ''
  if (!target) return bad('"target" must be the lab tag the model predicts.')

  const rawInputs = doc.inputs
  if (
    !Array.isArray(rawInputs) ||
    rawInputs.length === 0 ||
    !rawInputs.every(t => typeof t === 'string' && t.trim())
  ) {
    return bad('"inputs" must be a list of the model\'s input tag names.')
  }
  const inputs = (rawInputs as string[]).map(t => t.trim())
  const repeated = inputs.filter((t, i) => inputs.indexOf(t) !== i)
  if (repeated.length) {
    return bad(
      `"inputs" lists ${[...new Set(repeated)].join(', ')} more than once.`,
    )
  }
  if (inputs.includes(target)) {
    return bad(`The target "${target}" is also listed in "inputs".`)
  }
  if (
    inputs.includes(REFERENCE_TIMESTAMP_KEY) ||
    target === REFERENCE_TIMESTAMP_KEY
  ) {
    return bad(
      `"${REFERENCE_TIMESTAMP_KEY}" is the time of each row, not a tag.`,
    )
  }

  const metrics = doc.metrics
  if (!isRecord(metrics)) {
    return bad(
      '"metrics" must be an object such as {"r2": 0.9, "rmse": 1.2, "mae": 0.8}.',
    )
  }
  const missingMetrics = REQUIRED_METRICS.filter(
    m => !isFiniteNumber(metrics[m]),
  )
  if (missingMetrics.length) {
    return bad(`"metrics" needs a number for ${missingMetrics.join(', ')}.`)
  }
  const nonNumeric = Object.entries(metrics).filter(
    ([, v]) => !isFiniteNumber(v),
  )
  if (nonNumeric.length) {
    return bad(
      `Every metric must be a number; ${nonNumeric.map(([k]) => k).join(', ')} is not.`,
    )
  }

  const rows = doc.rows
  if (!Array.isArray(rows) || rows.length === 0) {
    return bad('"rows" must list the reference readings, one object per time.')
  }
  if (rows.length > REFERENCE_MAX_ROWS) {
    return bad(
      `"rows" has ${rows.length.toLocaleString()} rows; the limit is ${REFERENCE_MAX_ROWS.toLocaleString()}.`,
    )
  }
  const columns = [...inputs, target]
  let labelledCount = 0
  const instants = new Set<number>()
  for (let i = 0; i < rows.length; i += 1) {
    const row: unknown = rows[i]
    if (!isRecord(row)) return bad(`Row ${i + 1} is not an object.`)
    const stamp = row[REFERENCE_TIMESTAMP_KEY]
    const instant = typeof stamp === 'string' ? Date.parse(stamp) : NaN
    if (Number.isNaN(instant)) {
      return bad(
        `Row ${i + 1} has no usable "${REFERENCE_TIMESTAMP_KEY}" (ISO 8601, e.g. "2026-10-01T08:00:00+07:00").`,
      )
    }
    if (instants.has(instant)) {
      return bad(
        `Row ${i + 1} repeats a "${REFERENCE_TIMESTAMP_KEY}" already used. Give each time one row.`,
      )
    }
    instants.add(instant)
    const absent = columns.filter(c => !(c in row))
    if (absent.length) {
      return bad(
        `Row ${i + 1} has no key for ${absent.slice(0, 5).join(', ')}. Use null for a missing reading.`,
      )
    }
    if (isFiniteNumber(row[target])) labelledCount += 1
  }
  if (labelledCount < REFERENCE_MIN_LABELLED_ROWS) {
    return bad(
      `Only ${labelledCount} row(s) have a number for the target "${target}". The model is scored on at least ${REFERENCE_MIN_LABELLED_ROWS}.`,
    )
  }

  const reference = { ...doc, target, inputs } as unknown as ReferenceFile
  return {
    ok: true,
    reference,
    summary: {
      fileName,
      inputs,
      target,
      rowCount: rows.length,
      labelledCount,
      metrics: metrics as ReferenceMetrics,
    },
  }
}

/**
 * Whether the file's inputs fit what the model file says it expects, or null
 * when they do (or when nothing is known yet — the Step 3 check decides).
 */
export function referenceInputsProblem(
  inputs: readonly string[],
  knowledge: InputKnowledge,
): string | null {
  if (knowledge.kind === 'names') {
    const expected = new Set(knowledge.names)
    const missing = knowledge.names.filter(n => !inputs.includes(n))
    const extra = inputs.filter(n => !expected.has(n))
    if (!missing.length && !extra.length) return null
    const parts: string[] = []
    if (missing.length) {
      parts.push(`the model needs ${missing.slice(0, 5).join(', ')}`)
    }
    if (extra.length) {
      parts.push(`the model does not use ${extra.slice(0, 5).join(', ')}`)
    }
    return `The reference inputs do not match the model file: ${parts.join('; ')}.`
  }
  if (knowledge.kind === 'count' && knowledge.count !== inputs.length) {
    return `The model expects ${knowledge.count} input(s) but the reference lists ${inputs.length}.`
  }
  return null
}

/** A filled-in example, for the "Download template" link. */
export function referenceTemplate(): string {
  return `${JSON.stringify(
    {
      schemaVersion: REFERENCE_SCHEMA_VERSION,
      target: 'LAB_TAG.lab',
      inputs: ['INPUT_TAG_1.PV', 'INPUT_TAG_2.PV'],
      metrics: { r2: 0.91, rmse: 0.42, mae: 0.31 },
      rows: [
        {
          timestamp: '2026-10-01T08:00:00+07:00',
          'INPUT_TAG_1.PV': 12.5,
          'INPUT_TAG_2.PV': 301.2,
          'LAB_TAG.lab': 4.1,
        },
        {
          timestamp: '2026-10-01T09:00:00+07:00',
          'INPUT_TAG_1.PV': 12.7,
          'INPUT_TAG_2.PV': 300.8,
          'LAB_TAG.lab': null,
        },
      ],
      trainedWith: { 'scikit-learn': '1.5.2' },
      description: 'Optional note about how and on what the model was trained.',
    },
    null,
    2,
  )}\n`
}

/** Metric values as the Step 3 comparison shows them. */
export function formatMetric(value: number | undefined): string {
  if (value === undefined || !Number.isFinite(value)) return '—'
  return Math.abs(value) >= 1000 ? value.toFixed(0) : value.toPrecision(4)
}
