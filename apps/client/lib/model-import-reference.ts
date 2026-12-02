import type { InputKnowledge } from '@/lib/model-import-setup'
import type {
  ReferenceFeature,
  ReferenceFile,
  ReferenceMetrics,
} from '@/services/model-import'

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
/** MODEL-IMPORT-011. Longest `evaluationPeriod` read from PI in one go. */
export const REFERENCE_MAX_PERIOD_DAYS = 366
/** The metrics every reference file must report. Others are kept as given. */
export const REQUIRED_METRICS = ['r2', 'rmse', 'mae'] as const

/** What the file says, for the summary card and Step 3. */
export interface ReferenceSummary {
  fileName: string
  inputs: string[]
  target: string
  /** Inline rows only; null when the readings come from `period`. */
  rowCount: number | null
  /** Rows with a number for the target: the ones the check scores. Null for
   *  a period, whose readings are known only once read from PI. */
  labelledCount: number | null
  /** MODEL-IMPORT-011. Read from PI over this period instead of `rows`. */
  period: { start: string; end: string } | null
  interval: string | null
  /** MODEL-IMPORT-014. Steps in the recipe; 0 when the inputs are raw tags. */
  featureCount: number
  /** The PI tags actually read (raw tags behind the inputs). */
  rawTags: string[]
  /** MODEL-IMPORT-016. Tags with a stated operating range. */
  rangeCount: number
  /** What the trainer reported; null when the file (or the form) gave none. */
  metrics: ReferenceMetrics | null
}

/**
 * MODEL-IMPORT-023. A reference file that is fine except that it says nothing
 * about WHEN to check the model (no "rows", no "evaluationPeriod"). Kept so
 * the user can pick the check period on the page instead of re-editing the
 * file. The period is for the check only.
 */
export interface PendingCheckPeriod {
  /** The file's JSON, re-parsed with the picked period added. */
  text: string
  fileName: string
  target: string
  inputCount: number
  /** The file's own "interval", or null when it gives none. */
  interval: string | null
}

export type ParsedReference =
  | { ok: true; reference: ReferenceFile; summary: ReferenceSummary }
  | { ok: false; error: string; needsPeriod?: PendingCheckPeriod }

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

  // MODEL-IMPORT-012. Optional; when given, r2 / rmse / mae are required.
  const metrics = doc.metrics
  if (metrics !== undefined) {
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
  }
  const reportedMetrics = isRecord(metrics)
    ? (metrics as ReferenceMetrics)
    : null

  const hasRows = doc.rows !== undefined
  const hasPeriod = doc.evaluationPeriod !== undefined
  if (hasRows && hasPeriod) {
    return bad(
      'Give either "rows" (the reference readings) or "evaluationPeriod" (start and end, read from PI), not both.',
    )
  }
  if (!hasRows && !hasPeriod) {
    // MODEL-IMPORT-023. Not refused: the user picks the check period.
    const interval =
      typeof doc.interval === 'string' && /^\d+[smhd]$/.test(doc.interval)
        ? doc.interval
        : null
    return {
      ok: false,
      error:
        'The file gives no evaluation period. Pick one to check the model on.',
      needsPeriod: {
        text,
        fileName,
        target,
        inputCount: inputs.length,
        interval,
      },
    }
  }
  if (
    !hasPeriod &&
    (doc.features !== undefined || inputs.some(isEngineeredName))
  ) {
    return bad(
      '"features" needs "evaluationPeriod": the raw tags are read from PI and the features computed from them.',
    )
  }
  if (hasPeriod) {
    const period = doc.evaluationPeriod
    const problem = periodProblem(period, Date.now())
    if (problem) return bad(problem)
    const interval = doc.interval
    if (
      interval !== undefined &&
      (typeof interval !== 'string' || !/^\d+[smhd]$/.test(interval))
    ) {
      return bad('"interval" is a number and s, m, h or d, e.g. "5m".')
    }
    const p = period as { start: string; end: string }
    // MODEL-IMPORT-015. No recipe given but the inputs are engineered names:
    // read the recipe off the names.
    let given = doc.features
    if (given === undefined) {
      const derived = deriveRecipe(
        inputs,
        typeof interval === 'string' ? interval : null,
      )
      if (derived && 'error' in derived) return bad(derived.error)
      if (derived) given = derived.features
    }
    const featureProblem = featuresProblem(given, inputs, target)
    if (featureProblem) return bad(featureProblem)
    const features = (given as ReferenceFeature[] | undefined) ?? []
    const rangeProblem = rangesProblem(
      doc.ranges,
      [...inputs, ...rawTagsOf(features, inputs, target)],
      target,
    )
    if (rangeProblem) return bad(rangeProblem)
    const reference = {
      ...doc,
      target,
      inputs,
      ...(features.length ? { features } : {}),
    } as unknown as ReferenceFile
    return {
      ok: true,
      reference,
      summary: {
        fileName,
        inputs,
        target,
        rowCount: null,
        labelledCount: null,
        period: { start: p.start, end: p.end },
        interval: typeof interval === 'string' ? interval : null,
        featureCount: features.length,
        rawTags: rawTagsOf(features, inputs, target),
        rangeCount: isRecord(doc.ranges) ? Object.keys(doc.ranges).length : 0,
        metrics: reportedMetrics,
      },
    }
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

  const rowsRangeProblem = rangesProblem(doc.ranges, inputs, target)
  if (rowsRangeProblem) return bad(rowsRangeProblem)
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
      period: null,
      interval: null,
      featureCount: 0,
      rawTags: inputs,
      rangeCount: isRecord(doc.ranges) ? Object.keys(doc.ranges).length : 0,
      metrics: reportedMetrics,
    },
  }
}

/** Why an `evaluationPeriod` cannot be read, or null when it can. Same rule
 *  as the server's `periodProblem`. */
export function periodProblem(period: unknown, now: number): string | null {
  const p = isRecord(period) ? period : {}
  const start = typeof p.start === 'string' ? Date.parse(p.start) : NaN
  const end = typeof p.end === 'string' ? Date.parse(p.end) : NaN
  if (Number.isNaN(start) || Number.isNaN(end)) {
    return '"evaluationPeriod" needs an ISO 8601 "start" and "end", e.g. "2026-10-01T00:00:00+07:00".'
  }
  if (end <= start) return '"evaluationPeriod.end" must be after its "start".'
  if (end > now) {
    return '"evaluationPeriod.end" is in the future; PI has no readings there yet.'
  }
  const days = (end - start) / 864e5
  if (days > REFERENCE_MAX_PERIOD_DAYS) {
    return `"evaluationPeriod" spans ${Math.ceil(days)} days; the limit is ${REFERENCE_MAX_PERIOD_DAYS}. Use the period the model was evaluated on.`
  }
  return null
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
      evaluationPeriod: {
        start: '2026-09-01T00:00:00+07:00',
        end: '2026-10-01T00:00:00+07:00',
      },
      interval: '5m',
      ranges: {
        'INPUT_TAG_1.PV': { min: 0, max: 50 },
        'INPUT_TAG_2.PV': { min: 250, max: 350 },
      },
      trainedWith: { 'scikit-learn': '1.9.0' },
      description:
        'Optional. Instead of evaluationPeriod you may give "rows": [{"timestamp": "...", "<tag>": 1.0, ...}].',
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

/** A period as local dates for the summary card, e.g. "2026-09-01 to 2026-10-01". */
export function formatPeriod(period: { start: string; end: string }): string {
  const day = (iso: string) => {
    const d = new Date(Date.parse(iso))
    if (Number.isNaN(d.getTime())) return iso
    const pad = (n: number) => String(n).padStart(2, '0')
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
  }
  return `${day(period.start)} to ${day(period.end)}`
}

/** MODEL-IMPORT-012. What Step 1's form holds when there is no reference file. */
export interface ReferenceForm {
  inputs: string[]
  target: string
  /** `datetime-local` values: plant (local) wall-clock, no zone. */
  start: string
  end: string
  interval: string
}

/** `yyyy-MM-ddTHH:mm` local wall-clock → ISO 8601 with this browser's offset. */
function localToIso(value: string): string {
  const ms = new Date(value).getTime()
  if (Number.isNaN(ms)) return value
  const d = new Date(ms)
  const off = -d.getTimezoneOffset()
  const sign = off >= 0 ? '+' : '-'
  const pad = (n: number) => String(Math.trunc(Math.abs(n))).padStart(2, '0')
  return `${value.length === 16 ? `${value}:00` : value}${sign}${pad(off / 60)}:${pad(off % 60)}`
}

/**
 * MODEL-IMPORT-023. The file with the check period the user picked (local
 * `yyyy-MM-ddTHH:mm` stamps), and its interval when the file gave none,
 * checked by the same rules as a file that carried them.
 */
export function withCheckPeriod(
  pending: PendingCheckPeriod,
  start: string,
  end: string,
  interval: string,
): ParsedReference {
  let doc: Record<string, unknown>
  try {
    doc = JSON.parse(pending.text) as Record<string, unknown>
  } catch {
    return bad('The file is not valid JSON.')
  }
  return parseReferenceText(
    JSON.stringify({
      ...doc,
      evaluationPeriod: { start: localToIso(start), end: localToIso(end) },
      interval: pending.interval ?? interval,
    }),
    pending.fileName,
  )
}

/**
 * The form as a reference file, checked by the SAME rules as an uploaded one
 * (`parseReferenceText`), so the two ways in cannot drift apart.
 */
export function referenceFromForm(form: ReferenceForm): ParsedReference {
  const doc = {
    schemaVersion: REFERENCE_SCHEMA_VERSION,
    target: form.target.trim(),
    inputs: form.inputs.map(t => t.trim()).filter(Boolean),
    evaluationPeriod: {
      start: localToIso(form.start),
      end: localToIso(form.end),
    },
    ...(form.interval ? { interval: form.interval } : {}),
  }
  return parseReferenceText(JSON.stringify(doc), 'Entered on this page')
}

const FEATURE_KINDS = [
  'lag',
  'rolling',
  'delta',
  'arith',
  'ratio',
  'log',
  'formula',
]

/** MODEL-IMPORT-014. Mirrors softsensor_scaling feature_column_name. */
export function featureColumnName(f: ReferenceFeature): string | null {
  if (f.output && f.output.trim()) return f.output.trim()
  switch (f.kind) {
    case 'lag':
      return f.tag && f.k ? `${f.tag}__lag${f.k}` : null
    case 'rolling':
      return f.tag && f.window && f.agg
        ? `${f.tag}__roll${f.window}_${f.agg}`
        : null
    case 'delta':
      return f.tag ? `${f.tag}__delta` : null
    case 'log':
      return f.tag ? `${f.tag}__log` : null
    case 'arith':
      return f.tags && f.op ? f.tags.join(`__${f.op}__`) : null
    case 'ratio':
      return f.tags ? f.tags.join('__over__') : null
    default:
      return null
  }
}

/**
 * MODEL-IMPORT-017. A formula over real tag names rewritten to aliases, as
 * the server's `tokenizeFormula` does (change both). Tags are matched
 * longest-first and only from `tags`, so a name holding "/" or "."
 * (`S001Spgr60/60f.Lab`) is never read as arithmetic.
 */
export function tokenizeFormula(
  expr: string,
  tags: readonly string[],
): { expr: string; vars: Record<string, string>; unknown: string[] } {
  const ordered = [...new Set(tags)].sort((a, b) => b.length - a.length)
  const vars: Record<string, string> = {}
  let out = ''
  let i = 0
  while (i < expr.length) {
    const tag = ordered.find(t => expr.startsWith(t, i))
    if (tag) {
      let alias = Object.keys(vars).find(k => vars[k] === tag)
      if (!alias) {
        alias = `c${Object.keys(vars).length}`
        vars[alias] = tag
      }
      out += ` ${alias} `
      i += tag.length
    } else {
      out += expr[i]
      i += 1
    }
  }
  const leftover = out
    .replace(/\b\d+(\.\d+)?(e[+-]?\d+)?\b/gi, ' ')
    .match(/[A-Za-z_][A-Za-z0-9_.]*/g)
  const unknown = [...new Set((leftover ?? []).filter(t => !(t in vars)))]
  return { expr: out.replace(/\s+/g, ' ').trim(), vars, unknown }
}

/** MODEL-IMPORT-017. Why a formula step cannot be computed, or null. Same
 *  messages as the server's `formulaProblem`. */
export function formulaProblem(f: ReferenceFeature): string | null {
  if (!f.expr || !f.tags || f.tags.length === 0) {
    return 'a formula needs "expr" and the "tags" it reads.'
  }
  const t = tokenizeFormula(f.expr, f.tags)
  if (t.unknown.length > 0) {
    return `"${t.unknown.slice(0, 3).join('", "')}" is not in its "tags". List every tag the formula reads.`
  }
  if (Object.keys(t.vars).length === 0) {
    return 'the formula reads none of its "tags".'
  }
  if (/[^\sc0-9.+\-*/()eE]/.test(t.expr)) {
    return 'only + - * / and parentheses are supported.'
  }
  const read = Object.values(t.vars)
  const unused = f.tags.filter(tag => !read.includes(tag))
  if (unused.length > 0) {
    return `"${unused[0]}" is listed in "tags" but the formula does not read it.`
  }
  return null
}

/** The base tags a formula reads, guessed from its text the way the
 *  feature-preset parser does: PI-style names ending in a point suffix
 *  (.PV, .CPV, .MV, .SV, .OP, .lab, .Lab). Only a starting point for the
 *  user to correct; the formula is checked against what they confirm. */
export function guessFormulaTags(expr: string): string[] {
  const rx = /[A-Za-z0-9_][A-Za-z0-9_\-/#]*\.(?:C?PV|MV|SV|OP|[Ll]ab)\b/g
  return [...new Set(expr.match(rx) ?? [])]
}

/** The PI tags behind the inputs: same rule as the server's referenceRawTags. */
export function rawTagsOf(
  features: readonly ReferenceFeature[],
  inputs: readonly string[],
  target: string,
): string[] {
  const produced = new Set<string>()
  const raw: string[] = []
  const add = (t: string) => {
    if (t !== target && !produced.has(t) && !raw.includes(t)) raw.push(t)
  }
  for (const f of features) {
    for (const t of f.tag ? [f.tag] : (f.tags ?? [])) add(t)
    const name = featureColumnName(f)
    if (name) produced.add(name)
  }
  for (const t of inputs) add(t)
  return raw
}

function featuresProblem(
  value: unknown,
  inputs: readonly string[],
  target: string,
): string | null {
  if (value === undefined) return null
  if (!Array.isArray(value) || value.length === 0) {
    return '"features" must be a list of recipe steps.'
  }
  const names: string[] = []
  for (let i = 0; i < value.length; i += 1) {
    const f: unknown = value[i]
    if (!isRecord(f) || !FEATURE_KINDS.includes(String(f.kind))) {
      return `Feature ${i + 1} must have a kind of ${FEATURE_KINDS.join(', ')}.`
    }
    const step = f as unknown as ReferenceFeature
    const name = featureColumnName(step)
    if (!name) {
      return `Feature ${i + 1} (${String(f.kind)}) is missing a field: lag needs tag and k, rolling needs tag, window and agg, arith needs two tags and op, formula needs output, expr and tags.`
    }
    if (
      (step.kind === 'arith' || step.kind === 'ratio') &&
      step.tags?.length !== 2
    ) {
      return `Feature ${i + 1} (${step.kind}) needs exactly two tags.`
    }
    if (step.kind === 'formula') {
      const why = formulaProblem(step)
      if (why) return `Feature ${i + 1} ("${name}"): ${why}`
    }
    const reads =
      typeof f.tag === 'string' ? [f.tag] : Array.isArray(f.tags) ? f.tags : []
    if (reads.includes(target)) {
      return `A feature reads the target "${target}". A model cannot be given the value it predicts.`
    }
    names.push(name)
  }
  if (!names.some(n => inputs.includes(n))) {
    return 'None of the features is listed in "inputs". "inputs" are the model\'s columns, named as the features produce them (e.g. "FIC505.PV__lag24").'
  }
  return null
}

/** Minutes in an interval like "5m" / "1h"; null when unreadable. */
function intervalMinutes(interval: string): number | null {
  const m = /^(\d+)([smhd])$/.exec(interval.trim())
  if (!m) return null
  const n = Number(m[1])
  return { s: n / 60, m: n, h: n * 60, d: n * 1440 }[
    m[2] as 's' | 'm' | 'h' | 'd'
  ]
}

const NAMED: {
  rx: RegExp
  make: (tag: string, rows: number) => ReferenceFeature
}[] = [
  { rx: /^(.+)_lag(\d+)h$/, make: (tag, k) => ({ kind: 'lag', tag, k }) },
  {
    rx: /^(.+)_rmean(\d+)h$/,
    make: (tag, window) => ({ kind: 'rolling', tag, window, agg: 'mean' }),
  },
  {
    rx: /^(.+)_rstd(\d+)h$/,
    make: (tag, window) => ({ kind: 'rolling', tag, window, agg: 'std' }),
  },
  {
    rx: /^(.+)_rmin(\d+)h$/,
    make: (tag, window) => ({ kind: 'rolling', tag, window, agg: 'min' }),
  },
  {
    rx: /^(.+)_rmax(\d+)h$/,
    make: (tag, window) => ({ kind: 'rolling', tag, window, agg: 'max' }),
  },
]

/** True when a column name looks like an engineered feature of a base tag. */
export function isEngineeredName(name: string): boolean {
  return (
    NAMED.some(p => p.rx.test(name)) ||
    /^.+_diff$/.test(name) ||
    /^.+?_minus_.+$/.test(name)
  )
}

/**
 * MODEL-IMPORT-015. A recipe read off the model's own column names, so a
 * model trained on "FIC307.PV_lag24h" style features needs no conversion:
 * `_lag{N}h` → lag, `_rmean/_rstd/_rmin/_rmax{N}h` → rolling, `_diff` → delta,
 * `A_minus_B` → A − B. Hours become rows of `interval`. Each step keeps the
 * model's name as its `output`; names that match nothing are taken as base
 * PI tags. Returns null when nothing is engineered.
 */
export function deriveRecipe(
  names: readonly string[],
  interval: string | null,
): { features: ReferenceFeature[] } | { error: string } | null {
  if (!names.some(isEngineeredName)) return null
  const minutes = interval ? intervalMinutes(interval) : null
  if (!minutes) {
    return {
      error:
        'The model takes engineered features (e.g. "_lag24h"). Set "interval" to the step it was trained on, e.g. "1h", so hours can be turned into rows.',
    }
  }
  const features: ReferenceFeature[] = []
  for (const name of names) {
    const hit = NAMED.find(p => p.rx.test(name))
    if (hit) {
      const [, tag, hours] = hit.rx.exec(name) as RegExpExecArray
      const rows = (Number(hours) * 60) / minutes
      if (!Number.isInteger(rows) || rows < 1) {
        return {
          error: `"${name}": ${hours}h is not a whole number of ${interval} steps.`,
        }
      }
      features.push({ ...hit.make(tag ?? '', rows), output: name })
      continue
    }
    const diff = /^(.+)_diff$/.exec(name)
    if (diff) {
      features.push({ kind: 'delta', tag: diff[1], output: name })
      continue
    }
    const minus = /^(.+?)_minus_(.+)$/.exec(name)
    if (minus) {
      features.push({
        kind: 'arith',
        tags: [minus[1] ?? '', minus[2] ?? ''],
        op: 'sub',
        output: name,
      })
    }
  }
  return { features }
}

/** MODEL-IMPORT-016. Same rule as the server's rangesProblem. */
function rangesProblem(
  value: unknown,
  known: readonly string[],
  target: string,
): string | null {
  if (value === undefined) return null
  if (!isRecord(value)) {
    return '"ranges" must be an object such as {"TAG.PV": {"min": 0, "max": 100}}.'
  }
  const names = new Set(known)
  for (const [tag, r] of Object.entries(value)) {
    if (tag === target) {
      return `"ranges" names the target "${target}"; ranges are for the model's inputs.`
    }
    if (!names.has(tag)) {
      return `"ranges" names "${tag}", which is neither an input nor a base tag of this model.`
    }
    if (!isRecord(r) || !isFiniteNumber(r.min) || !isFiniteNumber(r.max)) {
      return `"ranges.${tag}" needs a number "min" and "max".`
    }
    if (!(r.max > r.min))
      return `"ranges.${tag}": max must be greater than min.`
  }
  return null
}
