/**
 * MODEL-FLOW-019-T12 — advisory acceptance criteria, now a BARE COMPARISON
 * between two figures of the same run rather than a ratio with a typed
 * ceiling (T11's shape). REVERSES T11 on the user's own ground: no
 * threshold is derivable from this system's data (MODEL-FLOW-020-T03 ran a
 * real capacity ladder at three effective sample sizes and got THREE
 * DIFFERENT ORDERINGS of the same five settings), so no number should be
 * typed at all. A criterion is `{left, operator, right}` — free operator,
 * chosen operands, no value.
 *
 * Pure module — no React, no IO, same as `lib/metric-ranking.ts`/
 * `lib/metric-source.ts`.
 *
 * OFFERABLE PAIRS ARE DERIVED, NEVER HAND-LISTED (AC24/AC25/AC29).
 * `offerablePairs()` builds every operand this system can name, forms every
 * ordered pair, and keeps the ones that survive three rules — the only place
 * that knowledge lives. The operator and the operands are otherwise free: a
 * user may judge any figure against any other, e.g. `Test RMSE < Test SD of
 * lab values`.
 *
 * EVERY OPERAND NAMES ITS SPLIT. Test and Validate are never merged or left
 * implicit, so a row always says which rows of data it speaks about.
 *
 * THE THREE RULES, each tied to a stated fact rather than a preference:
 *
 * 1. Not the same figure twice (a figure compared to itself decides nothing).
 * 2. Both operands share a unit class (AC25). RMSE/MAE/SD are all in the
 *    target's own units; R² is dimensionless.
 * 3. No algebraic certainty WITHIN ONE SPLIT (AC24). For any residual vector,
 *    MAE <= RMSE (power-mean inequality). On the same split a bare comparison
 *    on that pair fires on every run that will ever exist in one direction —
 *    a warning with no information. ACROSS splits (Test MAE vs Validate RMSE)
 *    they are different rows, the order is not fixed, and the pair is allowed.
 *    The SD operand is the spread of the PREDICTIONS, which has no fixed order
 *    against RMSE, so `RMSE vs SD` is offered.
 *
 * TWO SDs, BOTH TEST-SPLIT ONLY. `sd` (labelled "error SD", a name kept
 * for continuity) reads the spread of the model's PREDICTIONS (y_pred);
 * `target-sd` is the spread of the LAB VALUES. `Test RMSE < Test SD of lab
 * values` is "beats always guessing the mean" — the same statement as Test
 * R² > 0.
 * Neither has a Validate figure: the compare page no longer computes one, and
 * a CV run, which has no test split, therefore has no SD.
 *
 * CANONICAL FORM ON COMMIT (AC31/AC38). With the operator free, `A < B`
 * and `B > A` are the same criterion written two ways, and nothing stops a
 * user adding both — two rows that mark identically and cannot be told
 * apart. `canonicalise` fixes the operand order by a stable key and
 * expresses the operator in that frame; `criterionEqual` compares
 * canonicalised criteria, so an already-added filter built on it actually
 * excludes the mirror. This hazard is NEW here — T11's pairs were
 * pre-oriented by `KNOWN_INEQUALITIES` and no mirror could be constructed.
 *
 * ONE NUMBER SURVIVES AND IT IS NOT TYPED (AC33). `{kind: 'r2-floor'}` is a
 * checkbox with no input field: `Validate R² >= 0`, structural rather than
 * chosen — the line at which a model stops beating the target's own mean
 * (RMSE/SD(y_true) <= 1 is algebraically R² > 0). Pinned to the validation
 * holdout: R² >= 0 is a THRESHOLD, and openDecision 10's holdout-only
 * narrowing for thresholds was not reopened by this task. Its comparator
 * is derived from `RANK_DIRECTION`, never chosen.
 */
import { RANK_DIRECTION, type RankMetricKey } from './metric-ranking'
import {
  METRIC_SOURCE_LABELS,
  metricValueOf,
  type HoldoutAbsence,
  type SourcedMetrics,
} from './metric-source'
import { METRIC_META, type MetricKey } from './model-metrics'
import type { ResidualSdAbsence, ResidualSdCell } from './residual-sd'

export type ThresholdSource = 'test-split' | 'holdout'

/** What a criterion can read: a model metric, or the SD of the lab values
 *  (`target-sd`, test split only). */
export type CriterionMetric = MetricKey | 'target-sd'

export type ComparisonOperator = 'lt' | 'gt'

/**
 * One side of a comparison. `source` names which split this operand reads.
 * Every operand the builder offers carries one; an operand WITHOUT one (a
 * criterion made before sources were mandatory, kept in the session) reads
 * as `test-split`.
 */
export interface ComparisonOperand {
  metric: CriterionMetric
  source?: ThresholdSource
}

export interface ComparisonPair {
  left: ComparisonOperand
  right: ComparisonOperand
}

export interface ComparisonCriterion {
  kind: 'comparison'
  left: ComparisonOperand
  operator: ComparisonOperator
  right: ComparisonOperand
}

/** AC33. The one surviving number, and it is not typed — a checkbox. */
export interface R2FloorCriterion {
  kind: 'r2-floor'
}

/**
 * A metric against a number the user types, e.g. "Error SD > 2" or
 * "Test R² > 0.8". Added 2026-11-10 at the user's explicit request, which
 * REVERSES T12's "no number should be typed at all" for this one shape. The
 * refusals T12 rested on still apply, moved onto the number: no unit is
 * attached (the number is in whatever the metric reads), and a number that
 * makes the comparison come out one way for every run is refused
 * (`runThresholdRefusal`).
 */
export interface ThresholdCriterion {
  kind: 'threshold'
  left: ComparisonOperand
  operator: ComparisonOperator
  value: number
}

export type AcceptanceCriterion =
  | ComparisonCriterion
  | R2FloorCriterion
  | ThresholdCriterion

/**
 * Two prior shapes, both retained ONLY so a leftover value can be DETECTED
 * and migrated rather than silently discarded or crashing a render — T07's
 * `{metric, source, value}` and T11's `{left, right, ratio}`. Neither
 * carries `kind`, which is what `isLegacyCriterion` keys on.
 */
export type LegacyAcceptanceCriterion =
  | { metric: RankMetricKey; source: ThresholdSource; value: number }
  | {
      left: { metric: MetricKey; source?: ThresholdSource }
      right: { metric: MetricKey; source?: ThresholdSource }
      ratio: number
    }

function isCurrentCriterion(
  c: AcceptanceCriterion | LegacyAcceptanceCriterion,
): c is AcceptanceCriterion {
  return 'kind' in c
}

/** Detects CURRENT positively (`'kind' in c`) rather than detecting legacy
 *  directly, so an unknown future shape reads as legacy — counted,
 *  clearable, never reaching the evaluator — instead of silently reaching
 *  `evaluateCriterion` with fields it does not have. */
export function isLegacyCriterion(
  c: AcceptanceCriterion | LegacyAcceptanceCriterion,
): c is LegacyAcceptanceCriterion {
  return !isCurrentCriterion(c)
}

export type ThresholdVerdict = 'pass' | 'fail' | 'not-evaluated'

type UnitClass = 'target-units' | 'dimensionless'

const METRIC_UNIT_CLASS: Record<CriterionMetric, UnitClass> = {
  rmse: 'target-units',
  mae: 'target-units',
  sd: 'target-units',
  'target-sd': 'target-units',
  r2: 'dimensionless',
}

/** `[larger, smaller]` — the pair this table REFUSES, in either direction
 *  (AC24). T11 used this same table to ORIENT a ratio; T12 uses it to
 *  refuse the pair outright, since a bare comparison on an
 *  algebraically-ordered pair has no discriminating direction at all. */
const KNOWN_INEQUALITIES: readonly (readonly [
  CriterionMetric,
  CriterionMetric,
])[] = [['rmse', 'mae']]

function isKnownInequality(a: CriterionMetric, b: CriterionMetric): boolean {
  return KNOWN_INEQUALITIES.some(
    ([larger, smaller]) =>
      (a === larger && b === smaller) || (a === smaller && b === larger),
  )
}

/** Every figure this system can name: R²/RMSE/MAE on each split, plus the
 *  test split's error SD and SD of lab values. The universe
 *  `offerablePairs()` draws every candidate pair from, so the offered set is a
 *  DERIVATION over this list rather than a list of pairs itself. */
function allOperands(): ComparisonOperand[] {
  const rankable: MetricKey[] = ['r2', 'rmse', 'mae']
  const sources: ThresholdSource[] = ['test-split', 'holdout']
  const operands: ComparisonOperand[] = []
  for (const source of sources) {
    for (const metric of rankable) operands.push({ metric, source })
  }
  operands.push({ metric: 'sd', source: 'test-split' })
  operands.push({ metric: 'target-sd', source: 'test-split' })
  return operands
}

function sourceOf(op: ComparisonOperand): ThresholdSource {
  return op.source ?? 'test-split'
}

function operandKey(op: ComparisonOperand): string {
  return `${op.metric}:${sourceOf(op)}`
}

function operandEqual(a: ComparisonOperand, b: ComparisonOperand): boolean {
  return operandKey(a) === operandKey(b)
}

/** The three rules from the module doc, applied to one ordered candidate
 *  pair. Symmetric in the pair's two sides by construction, so calling it
 *  on `(a, b)` and `(b, a)` agrees — `offerablePairs()` relies on this to
 *  dedupe without biasing which side becomes canonical `left`. */
function isOfferablePair(a: ComparisonOperand, b: ComparisonOperand): boolean {
  if (operandEqual(a, b)) return false // rule 1
  if (METRIC_UNIT_CLASS[a.metric] !== METRIC_UNIT_CLASS[b.metric]) return false // rule 2 (AC25)
  // Rule 3 (AC24): only the SAME split is algebraically ordered.
  if (sourceOf(a) === sourceOf(b) && isKnownInequality(a.metric, b.metric)) {
    return false
  }
  return true
}

function canonicalPair(pair: ComparisonPair): ComparisonPair {
  return operandKey(pair.left) <= operandKey(pair.right)
    ? pair
    : { left: pair.right, right: pair.left }
}

/** Every comparison a user can pick, derived from `allOperands()` and the
 *  four rules above — never a hand-written list (see module doc). Returns
 *  each unordered pair exactly once, in a stable canonical order, so the
 *  picker and `canonicalise` agree on which side is `left` by default. */
export function offerablePairs(): ComparisonPair[]
export function offerablePairs(scope: 'retrain'): RetrainPair[]
export function offerablePairs(
  scope: 'run' | 'retrain' = 'run',
): ComparisonPair[] | RetrainPair[] {
  return scope === 'retrain' ? offerableRetrainPairs() : offerableRunPairs()
}

function offerableRunPairs(): ComparisonPair[] {
  const operands = allOperands()
  const seen = new Set<string>()
  const pairs: ComparisonPair[] = []
  for (const left of operands) {
    for (const right of operands) {
      if (!isOfferablePair(left, right)) continue
      const pair = canonicalPair({ left, right })
      const key = `${operandKey(pair.left)}|${operandKey(pair.right)}`
      if (seen.has(key)) continue
      seen.add(key)
      pairs.push(pair)
    }
  }
  return pairs
}

/** Every operand a free-form builder's left side may take. */
export function runBuilderOperands(): ComparisonOperand[] {
  return allOperands()
}

/** Every metric a builder's right side may take once `left` is picked — the
 *  same four rules as `offerablePairs()`, so the builder can never form a
 *  pair the picker would refuse (an always-one-way pair such as MAE vs RMSE
 *  stays refused). */
export function runPartnersOf(left: ComparisonOperand): ComparisonOperand[] {
  return allOperands().filter(op => isOfferablePair(left, op))
}

/** A typed number as it is shown: as entered, no unit. */
export function formatThreshold(value: number): string {
  return String(value)
}

/**
 * Why a typed number cannot be used against a metric of this unit class, or
 * null when it can. Refuses only what would make the comparison come out the
 * same way for every run that will ever exist — the same reason T12 refuses
 * MAE vs RMSE:
 * - an error in target units (RMSE, MAE, error SD, SD of lab values) is
 *   never below 0, so a number at or below 0 decides nothing;
 * - R² is never above 1, so a number at or above 1 decides nothing.
 */
function thresholdRefusalFor(
  unit: UnitClass,
  label: string,
  value: number,
): string | null {
  if (!Number.isFinite(value)) return 'Enter a number.'
  if (unit === 'target-units' && value <= 0) {
    return `${label} is never below 0, so this would always come out one way. Use a number above 0.`
  }
  if (unit === 'dimensionless' && value >= 1) {
    return `${label} is never above 1, so this would always come out one way. Use a number below 1.`
  }
  return null
}

export function runThresholdRefusal(
  left: ComparisonOperand,
  value: number,
): string | null {
  return thresholdRefusalFor(
    METRIC_UNIT_CLASS[left.metric],
    operandLabel(left),
    value,
  )
}

export function pairsEqual(a: ComparisonPair, b: ComparisonPair): boolean {
  const ca = canonicalPair(a)
  const cb = canonicalPair(b)
  return operandEqual(ca.left, cb.left) && operandEqual(ca.right, cb.right)
}

function invertOperator(op: ComparisonOperator): ComparisonOperator {
  return op === 'lt' ? 'gt' : 'lt'
}

/** AC31/AC38. Fixes the operand order by the same stable key
 *  `offerablePairs()` canonicalises pairs with, inverting the operator if
 *  the stored order does not already match — so `A < B` and `B > A` commit
 *  to the same criterion. */
export function canonicalise(c: ComparisonCriterion): ComparisonCriterion {
  if (operandKey(c.left) <= operandKey(c.right)) return c
  return {
    kind: 'comparison',
    left: c.right,
    operator: invertOperator(c.operator),
    right: c.left,
  }
}

/** Canonicalised equality — the ONE place "same criterion" is decided, so
 *  the picker's already-added filter and `useRunConfigDraft`'s dirty check
 *  cannot disagree about it. */
export function criterionEqual(
  a: AcceptanceCriterion,
  b: AcceptanceCriterion,
): boolean {
  if (a.kind === 'r2-floor' || b.kind === 'r2-floor') return a.kind === b.kind
  if (a.kind === 'threshold' || b.kind === 'threshold') {
    return (
      a.kind === 'threshold' &&
      b.kind === 'threshold' &&
      operandEqual(a.left, b.left) &&
      a.operator === b.operator &&
      a.value === b.value
    )
  }
  const ca = canonicalise(a)
  const cb = canonicalise(b)
  return (
    operandEqual(ca.left, cb.left) &&
    ca.operator === cb.operator &&
    operandEqual(ca.right, cb.right)
  )
}

/** Why an operand's value is absent — T02's own holdout reasons, `sd`'s own
 *  absence causes (`lib/residual-sd.ts`), or a cv-fold-estimate refused at
 *  the operand rather than reached through the absence path (AC28/V18). */
export type OperandAbsence =
  | HoldoutAbsence
  | ResidualSdAbsence
  | 'cross-validation'

export interface OperandReading {
  value: number | null
  absence: OperandAbsence | null
}

export interface CriterionEvaluation {
  verdict: ThresholdVerdict
  left: OperandReading
  right: OperandReading
}

/**
 * The two SD figures a criterion may read, both over the TEST split: the
 * spread of the model's errors (`error`) and the spread of the lab values
 * (`lab`). `null` for a figure this surface has not fetched (Step 3's preview
 * fetches neither). No Validate SD exists on the compare page.
 */
export interface SdFigures {
  error: ResidualSdCell | null
  lab: ResidualSdCell | null
}

/** Every surface that has no SD at all — Step 3's own criteria preview. */
export const NO_SD_FIGURES: SdFigures = { error: null, lab: null }

export interface ComparisonFigures {
  sourcedMetrics: SourcedMetrics[]
  /** The test split's two SDs. An SD-bearing pair on a surface that has
   *  neither reads `not-evaluated` here, honestly, rather than a fabricated
   *  number. */
  sd: SdFigures
  /** T02's own reason a HOLDOUT figure is absent for this run
   *  (`CandidateResult.holdoutAbsence`) — carried here so an absent
   *  holdout operand names WHY rather than degrading to a bare "not
   *  evaluated". Null when a holdout figure is present, or on a surface
   *  that has not fetched holdout absence at all. */
  holdoutAbsence: HoldoutAbsence | null
}

function isRankable(metric: CriterionMetric): metric is RankMetricKey {
  return metric in RANK_DIRECTION
}

/** THE single derivation of an operand's value — every surface that shows
 *  a figure beside a criterion, and the verdict itself, both call this
 *  (V14: two derivations of one comparison is how a row marked fail comes
 *  to display values that look like they pass). */
function readOperand(
  operand: ComparisonOperand,
  figures: ComparisonFigures,
): OperandReading {
  const source = sourceOf(operand)

  if (operand.metric === 'sd' || operand.metric === 'target-sd') {
    // Test split only: there is no Validate SD to read.
    if (source !== 'test-split') return { value: null, absence: 'not-recorded' }
    const cell = operand.metric === 'sd' ? figures.sd.error : figures.sd.lab
    if (!cell || cell.value === null) {
      return { value: null, absence: cell?.absence ?? 'not-recorded' }
    }
    return { value: cell.value, absence: null }
  }

  if (!isRankable(operand.metric)) {
    return { value: null, absence: 'not-recorded' }
  }

  const sourced = figures.sourcedMetrics.find(m => m.source === source)
  if (!sourced) {
    return {
      value: null,
      absence:
        source === 'holdout'
          ? (figures.holdoutAbsence ?? 'not-recorded')
          : 'not-recorded',
    }
  }
  const value = metricValueOf(sourced, operand.metric)
  return value === null
    ? { value: null, absence: 'not-recorded' }
    : { value, absence: null }
}

function evaluateComparison(
  criterion: ComparisonCriterion,
  figures: ComparisonFigures,
): CriterionEvaluation {
  const left = readOperand(criterion.left, figures)
  const right = readOperand(criterion.right, figures)
  if (left.value === null || right.value === null) {
    return { verdict: 'not-evaluated', left, right }
  }
  const holds =
    criterion.operator === 'lt'
      ? left.value < right.value
      : left.value > right.value
  return { verdict: holds ? 'pass' : 'fail', left, right }
}

/** AC33. Comparator derived from `RANK_DIRECTION`, never chosen — r2's
 *  direction is `'max'`, so the floor is `>= 0`. */
function evaluateR2Floor(figures: ComparisonFigures): CriterionEvaluation {
  const left = readOperand({ metric: 'r2', source: 'holdout' }, figures)
  const right: OperandReading = { value: 0, absence: null }
  if (left.value === null) return { verdict: 'not-evaluated', left, right }
  const holds = RANK_DIRECTION.r2 === 'max' ? left.value >= 0 : left.value <= 0
  return { verdict: holds ? 'pass' : 'fail', left, right }
}

function evaluateThreshold(
  criterion: ThresholdCriterion,
  figures: ComparisonFigures,
): CriterionEvaluation {
  const left = readOperand(criterion.left, figures)
  const right: OperandReading = { value: criterion.value, absence: null }
  if (left.value === null) return { verdict: 'not-evaluated', left, right }
  const holds =
    criterion.operator === 'lt'
      ? left.value < criterion.value
      : left.value > criterion.value
  return { verdict: holds ? 'pass' : 'fail', left, right }
}

export function evaluateCriterion(
  criterion: AcceptanceCriterion,
  figures: ComparisonFigures,
): CriterionEvaluation {
  if (criterion.kind === 'r2-floor') return evaluateR2Floor(figures)
  if (criterion.kind === 'threshold')
    return evaluateThreshold(criterion, figures)
  return evaluateComparison(criterion, figures)
}

/** One side of a pair/criterion, labelled on its own — the picker's grid
 *  renders each operand separately with an operator toggle between them,
 *  rather than a single combined string. */
export function operandLabel(op: ComparisonOperand): string {
  const split = METRIC_SOURCE_LABELS[sourceOf(op)]
  if (op.metric === 'target-sd') return `${split} SD of lab values`
  if (op.metric === 'sd') return `${split} error SD`
  return `${split} ${METRIC_META[op.metric].label}`
}

export function operatorSymbol(op: ComparisonOperator): string {
  return op === 'lt' ? '<' : '>'
}

/** For the "Add criteria" picker, which only ever offers a bare pair — no
 *  operator has been chosen yet. */
export function pairLabel(pair: ComparisonPair): string {
  return `${operandLabel(pair.left)} vs ${operandLabel(pair.right)}`
}

/** For a committed criterion of either kind — the row label Step 3 and
 *  Step 4 both render. */
export function criterionLabel(c: AcceptanceCriterion): string {
  if (c.kind === 'r2-floor') return `${METRIC_SOURCE_LABELS.holdout} R² ≥ 0`
  if (c.kind === 'threshold')
    return `${operandLabel(c.left)} ${operatorSymbol(c.operator)} ${formatThreshold(c.value)}`
  return `${operandLabel(c.left)} ${operatorSymbol(c.operator)} ${operandLabel(c.right)}`
}

const LOSS_ALIGNED_METRIC: Record<string, RankMetricKey> = {
  r2: 'r2',
  rmse: 'rmse',
  mae: 'mae',
  huber: 'mae',
}

/** Which metric to prioritise when suggesting a pair — the one closest to
 *  the training objective. */
export function lossAlignedMetric(loss: string): RankMetricKey | null {
  return LOSS_ALIGNED_METRIC[loss] ?? null
}

// ── MODEL-SERVE-026-T07: the 'retrain' scope ─────────────────────────────
//
// Every pair above compares two metrics of ONE run. A retrain's question
// compares figures across TWO versions on one window — the dimension that
// engine lacks. Added here as a scope, defaulting to the original ('run') so
// no existing call site changes and no MODEL-FLOW behaviour moves (this
// ledger's definition of done).
//
// Same discipline as the run scope: the offered set is DERIVED from an
// operand universe and stated rules, never a hand-written list, and no number
// is ever typed. Widened 2026-10-02 at the user's request from "RMSE vs RMSE
// only" to operator-built comparisons such as "RMSE < SD", where SD is the
// spread of the LAB VALUES on the window (user's choice) — RMSE < SD(target)
// is "beats always guessing the window's mean".

/** Which figure. `target-sd` is the lab values' spread (no version);
 *  `residual-sd` is a version's error spread. */
export type RetrainMetric = 'rmse' | 'mae' | 'r2' | 'residual-sd' | 'target-sd'
/** Whose figure: a version, or the window itself (`target-sd` only). */
export type RetrainSubject = 'candidate' | 'current' | 'window'
/** Which rows. Only the shared window carries BOTH versions on the same
 *  rows; 'own-test' (each version's own test split) is in the universe only
 *  so the rule below REFUSES it, rather than merely not listing it. */
export type RetrainPopulation = 'shared-window' | 'own-test'

export interface RetrainOperand {
  metric: RetrainMetric
  subject: RetrainSubject
  population: RetrainPopulation
}

export interface RetrainPair {
  left: RetrainOperand
  right: RetrainOperand
}

export interface RetrainComparisonCriterion {
  kind: 'retrain-comparison'
  left: RetrainOperand
  operator: ComparisonOperator
  right: RetrainOperand
}

/** The new version's R² on the shared window is at least 0. Untyped, like
 *  `R2FloorCriterion`. */
export interface RetrainR2FloorCriterion {
  kind: 'retrain-r2-floor'
}

/** A shared-window figure against a typed number, e.g. "New version error
 *  SD < 2" or "SD of lab values > 1". Same refusals as `ThresholdCriterion`
 *  (`retrainThresholdRefusal`). */
export interface RetrainThresholdCriterion {
  kind: 'retrain-threshold'
  left: RetrainOperand
  operator: ComparisonOperator
  value: number
}

export type RetrainCriterion =
  | RetrainComparisonCriterion
  | RetrainR2FloorCriterion
  | RetrainThresholdCriterion

const RETRAIN_UNIT: Record<RetrainMetric, 'target-units' | 'dimensionless'> = {
  rmse: 'target-units',
  mae: 'target-units',
  'residual-sd': 'target-units',
  'target-sd': 'target-units',
  r2: 'dimensionless',
}

/** `[larger, smaller]` that hold ALGEBRAICALLY for ONE version's own
 *  errors: RMSE >= MAE, and RMSE >= residual SD (RMSE² = SD² + bias²). A
 *  comparison between them can only ever come out one way, so it is
 *  refused — within one version. Across two versions it can go either way
 *  and is allowed. */
const RETRAIN_INEQUALITIES: readonly (readonly [
  RetrainMetric,
  RetrainMetric,
])[] = [
  ['rmse', 'mae'],
  ['rmse', 'residual-sd'],
]

function retrainOperandKey(op: RetrainOperand): string {
  return `${op.metric}:${op.subject}:${op.population}`
}

function allRetrainOperands(): RetrainOperand[] {
  const versionMetrics: RetrainMetric[] = ['rmse', 'mae', 'r2', 'residual-sd']
  const populations: RetrainPopulation[] = ['shared-window', 'own-test']
  const ops: RetrainOperand[] = []
  for (const population of populations) {
    for (const subject of ['candidate', 'current'] as const) {
      for (const metric of versionMetrics)
        ops.push({ metric, subject, population })
    }
    ops.push({ metric: 'target-sd', subject: 'window', population })
  }
  return ops
}

/** The rules, symmetric in the pair's sides:
 *  1. both on the shared window (two versions on different rows is the
 *     conflation 019-D03 closed — refused, in either order);
 *  2. not the same figure twice;
 *  3. same unit class (R² never meets an error in target units);
 *  4. no algebraic certainty within one version (RMSE vs its own MAE or
 *     residual SD). */
function isOfferableRetrainPair(a: RetrainOperand, b: RetrainOperand): boolean {
  if (a.population !== 'shared-window' || b.population !== 'shared-window')
    return false
  if (retrainOperandKey(a) === retrainOperandKey(b)) return false
  if (RETRAIN_UNIT[a.metric] !== RETRAIN_UNIT[b.metric]) return false
  if (
    a.subject === b.subject &&
    RETRAIN_INEQUALITIES.some(
      ([x, y]) =>
        (a.metric === x && b.metric === y) ||
        (a.metric === y && b.metric === x),
    )
  )
    return false
  return true
}

const SUBJECT_ORDER: Record<RetrainSubject, number> = {
  candidate: 0,
  current: 1,
  window: 2,
}

/** Canonical order: new version first, then current, then the window. */
function canonicalRetrainPair(pair: RetrainPair): RetrainPair {
  const l = SUBJECT_ORDER[pair.left.subject]
  const r = SUBJECT_ORDER[pair.right.subject]
  const leftFirst =
    l < r ||
    (l === r && retrainOperandKey(pair.left) <= retrainOperandKey(pair.right))
  return leftFirst ? pair : { left: pair.right, right: pair.left }
}

function offerableRetrainPairs(): RetrainPair[] {
  const operands = allRetrainOperands()
  const seen = new Set<string>()
  const pairs: RetrainPair[] = []
  for (const left of operands) {
    for (const right of operands) {
      if (!isOfferableRetrainPair(left, right)) continue
      const pair = canonicalRetrainPair({ left, right })
      const key = `${retrainOperandKey(pair.left)}|${retrainOperandKey(pair.right)}`
      if (seen.has(key)) continue
      seen.add(key)
      pairs.push(pair)
    }
  }
  return pairs
}

/** Every operand a builder's right side may take once `left` is picked. */
export function retrainPartnersOf(left: RetrainOperand): RetrainOperand[] {
  return allRetrainOperands().filter(op => isOfferableRetrainPair(left, op))
}

/** Every operand that has at least one partner — the builder's left list. */
export function retrainBuilderOperands(): RetrainOperand[] {
  return allRetrainOperands().filter(op => retrainPartnersOf(op).length > 0)
}

/** Every operand a typed number may be compared against: the shared-window
 *  figures only, the one population both versions are scored on. */
export function retrainThresholdOperands(): RetrainOperand[] {
  return allRetrainOperands().filter(op => op.population === 'shared-window')
}

export function retrainThresholdRefusal(
  left: RetrainOperand,
  value: number,
): string | null {
  if (left.population !== 'shared-window') {
    return 'Only figures on the shared validation window can be judged.'
  }
  return thresholdRefusalFor(
    RETRAIN_UNIT[left.metric],
    retrainOperandLabel(left),
    value,
  )
}

/** Both versions' figures and the window's own spread — read by ONE rule
 *  (lab-event rows, openDecision 2), never per criterion. */
export interface RetrainVersionFigures {
  rmse: number | null
  r2: number | null
  mae: number | null
  residualSd: number | null
}
export interface RetrainFigures {
  candidate: RetrainVersionFigures
  current: RetrainVersionFigures
  targetSd: number | null
}

function readRetrainOperand(
  op: RetrainOperand,
  figures: RetrainFigures,
): OperandReading {
  if (op.population !== 'shared-window') return { value: null, absence: null }
  if (op.subject === 'window') return { value: figures.targetSd, absence: null }
  const f = figures[op.subject]
  const value =
    op.metric === 'residual-sd'
      ? f.residualSd
      : op.metric === 'target-sd'
        ? figures.targetSd
        : f[op.metric]
  return { value, absence: null }
}

/** A stated verdict with BOTH readings — never a gate. 'not-evaluated'
 *  when a figure is undefined (e.g. R² of a target that never changed). */
export function evaluateRetrainCriterion(
  criterion: RetrainCriterion,
  figures: RetrainFigures,
): CriterionEvaluation {
  if (criterion.kind === 'retrain-r2-floor') {
    const left: OperandReading = { value: figures.candidate.r2, absence: null }
    const right: OperandReading = { value: 0, absence: null }
    if (left.value === null) return { verdict: 'not-evaluated', left, right }
    const holds =
      RANK_DIRECTION.r2 === 'max' ? left.value >= 0 : left.value <= 0
    return { verdict: holds ? 'pass' : 'fail', left, right }
  }
  if (criterion.kind === 'retrain-threshold') {
    const left = readRetrainOperand(criterion.left, figures)
    const right: OperandReading = { value: criterion.value, absence: null }
    if (left.value === null) return { verdict: 'not-evaluated', left, right }
    const holds =
      criterion.operator === 'lt'
        ? left.value < criterion.value
        : left.value > criterion.value
    return { verdict: holds ? 'pass' : 'fail', left, right }
  }
  const left = readRetrainOperand(criterion.left, figures)
  const right = readRetrainOperand(criterion.right, figures)
  if (left.value === null || right.value === null) {
    return { verdict: 'not-evaluated', left, right }
  }
  const holds =
    criterion.operator === 'lt'
      ? left.value < right.value
      : left.value > right.value
  return { verdict: holds ? 'pass' : 'fail', left, right }
}

/** The preset comparison for a version-vs-version pair of one metric, in
 *  the direction where the new version is better (`RANK_DIRECTION`). */
export function retrainCriterionFor(
  pair: RetrainPair,
): RetrainComparisonCriterion {
  const metric = pair.left.metric
  const lowerIsBetter = metric === 'r2' ? RANK_DIRECTION.r2 === 'min' : true
  return {
    kind: 'retrain-comparison',
    left: pair.left,
    operator: lowerIsBetter ? 'lt' : 'gt',
    right: pair.right,
  }
}

/** True when the comparison is one the rules offer (in either side order) —
 *  the check a builder and a stored criterion must both pass. */
export function isOfferableRetrainCriterion(
  c: RetrainComparisonCriterion,
): boolean {
  return isOfferableRetrainPair(c.left, c.right)
}

/** Same criterion regardless of side order: `A < B` equals `B > A`. */
export function retrainCriterionKey(c: RetrainCriterion): string {
  if (c.kind === 'retrain-r2-floor') return 'r2-floor'
  if (c.kind === 'retrain-threshold')
    return `${retrainOperandKey(c.left)}|${c.operator}|=${c.value}`
  const flip =
    canonicalRetrainPair({ left: c.left, right: c.right }).left !== c.left
  const op = flip ? (c.operator === 'lt' ? 'gt' : 'lt') : c.operator
  const pair = canonicalRetrainPair({ left: c.left, right: c.right })
  return `${retrainOperandKey(pair.left)}|${op}|${retrainOperandKey(pair.right)}`
}

const RETRAIN_METRIC_LABEL: Record<RetrainMetric, string> = {
  rmse: 'RMSE',
  mae: 'MAE',
  r2: 'R²',
  'residual-sd': 'error SD',
  'target-sd': 'SD of lab values',
}

export function retrainOperandLabel(op: RetrainOperand): string {
  if (op.subject === 'window') return RETRAIN_METRIC_LABEL[op.metric]
  const who = op.subject === 'candidate' ? 'New version' : 'Current version'
  return `${who} ${RETRAIN_METRIC_LABEL[op.metric]}`
}

export function retrainCriterionLabel(c: RetrainCriterion): string {
  if (c.kind === 'retrain-r2-floor')
    return 'New version R² ≥ 0 on the shared window'
  if (c.kind === 'retrain-threshold')
    return `${retrainOperandLabel(c.left)} ${operatorSymbol(c.operator)} ${formatThreshold(c.value)} on the shared window`
  return `${retrainOperandLabel(c.left)} ${operatorSymbol(c.operator)} ${retrainOperandLabel(c.right)} on the shared window`
}
