'use client'

import { Checkbox } from '@/components/ui/checkbox'
import { useLabEventCount } from '@/hooks/model/use-lab-event-count'
import { Button } from '@/components/ui/button'
import {
  evaluateRetrainCriterion,
  offerablePairs,
  retrainCriterionFor,
  retrainCriterionKey,
  retrainCriterionLabel,
  retrainOperandLabel,
  retrainPartnersOf,
  retrainThresholdOperands,
  retrainThresholdRefusal,
  type ComparisonOperator,
  type RetrainCriterion,
  type RetrainOperand,
} from '@/lib/acceptance-criteria'
import {
  CriteriaBuilder,
  type BuilderRight,
} from '@/app/(default)/models/create/components/pipeline/training-config/criteria-builder'
import type { LabEventSource } from '@/lib/retrain-lab-events'
import { CRITERION_VERDICT_CLASS } from '@/lib/retrain-verdict-style'
import { cn } from '@/lib/utils'

const R2_FLOOR: RetrainCriterion = { kind: 'retrain-r2-floor' }

/** The two one-click presets: new vs current RMSE (the "better" direction)
 *  and the untyped R² floor. Everything else is built below. */
function presetCriteria(): RetrainCriterion[] {
  const rmse = offerablePairs('retrain').find(
    p =>
      p.left.metric === 'rmse' &&
      p.right.metric === 'rmse' &&
      p.left.subject === 'candidate' &&
      p.right.subject === 'current',
  )
  return [...(rmse ? [retrainCriterionFor(rmse)] : []), R2_FLOOR]
}

const operandValue = (op: RetrainOperand) => `${op.metric}|${op.subject}`

/**
 * MODEL-SERVE-026-T07. The dialog's criteria block: chosen BEFORE the
 * retrain, none ticked by default. Two presets, plus the shared
 * `CriteriaBuilder` — [figure] [< or >] [figure or number]. Figure pairs
 * come from the engine's rules (same units, same window, able to go either
 * way); a typed number is refused only where it would decide nothing
 * (`retrainThresholdRefusal`). A criterion is a verdict the tab states; it
 * never blocks the retrain or a promote.
 */
export function RetrainCriteriaPicker({
  value,
  onChange,
  disabled,
  disabledReason,
}: {
  value: RetrainCriterion[]
  onChange: (next: RetrainCriterion[]) => void
  disabled?: boolean
  /** Shown instead of the help text when the block cannot be used. */
  disabledReason?: string | null
}) {
  const operands = retrainThresholdOperands()
  const byKey = (key: string) =>
    operands.find(o => operandValue(o) === key) ?? null

  const has = (c: RetrainCriterion) =>
    value.some(v => retrainCriterionKey(v) === retrainCriterionKey(c))
  const toggle = (c: RetrainCriterion, on: boolean) =>
    onChange(
      on
        ? [...value, c]
        : value.filter(v => retrainCriterionKey(v) !== retrainCriterionKey(c)),
    )
  const build = (
    leftKey: string,
    operator: ComparisonOperator,
    right: BuilderRight,
  ): RetrainCriterion | null => {
    const left = byKey(leftKey)
    if (!left) return null
    if (right.kind === 'number') {
      return { kind: 'retrain-threshold', left, operator, value: right.value }
    }
    const other = byKey(right.key)
    return other
      ? { kind: 'retrain-comparison', left, operator, right: other }
      : null
  }
  const presets = presetCriteria()
  const custom = value.filter(
    v => !presets.some(p => retrainCriterionKey(p) === retrainCriterionKey(v)),
  )

  return (
    <div className="space-y-1.5">
      <p className="text-sm font-medium text-foreground">Acceptance criteria</p>
      {presets.map(c => {
        const label = retrainCriterionLabel(c)
        return (
          <label
            key={label}
            className="flex items-start gap-2 text-xs text-muted-foreground"
          >
            <Checkbox
              checked={has(c)}
              disabled={disabled}
              className="mt-0.5"
              onCheckedChange={on => toggle(c, on === true)}
            />
            <span>{label}</span>
          </label>
        )
      })}

      <p className="pt-1 text-xs font-medium text-foreground">Add your own</p>
      <CriteriaBuilder
        idPrefix="retrain-criteria"
        leftOptions={operands.map(o => ({
          key: operandValue(o),
          label: retrainOperandLabel(o),
        }))}
        partnersOf={key => {
          const left = byKey(key)
          return left
            ? retrainPartnersOf(left).map(o => ({
                key: operandValue(o),
                label: retrainOperandLabel(o),
              }))
            : []
        }}
        numberRefusal={(key, n) => {
          const left = byKey(key)
          return left ? retrainThresholdRefusal(left, n) : 'Pick a figure.'
        }}
        isDuplicate={(key, operator, right) => {
          const c = build(key, operator, right)
          return c !== null && has(c)
        }}
        onAdd={(key, operator, right) => {
          const c = build(key, operator, right)
          if (c && !has(c)) toggle(c, true)
        }}
        disabled={disabled}
      />
      {custom.map(c => (
        <div
          key={retrainCriterionKey(c)}
          className="flex items-center justify-between gap-2 text-xs text-foreground"
        >
          <span>{retrainCriterionLabel(c)}</span>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="h-6 px-2 text-xs"
            disabled={disabled}
            onClick={() => toggle(c, false)}
          >
            Remove
          </Button>
        </div>
      ))}
      <p className="text-xs text-muted-foreground">
        {disabledReason ??
          'Judged at lab events on the validation window both versions are scored on. “SD of lab values” is the spread of the measured target there — RMSE below it means the model beats always guessing the average. A number is read in the figure’s own scale, with no unit. Comparisons that could only ever come out one way (a version’s RMSE against its own MAE or error SD, an error below 0, R² above 1) cannot be added. The result states pass or fail with both numbers; it never stops the retrain or Apply to Production.'}
      </p>
    </div>
  )
}

const fmt = (v: number | null) => (v === null ? '—' : v.toFixed(3))

/**
 * MODEL-SERVE-026-T07. Each chosen criterion's verdict, with BOTH readings,
 * read by the same lab-event rule as the comparison grid (openDecision 2).
 * A figure that cannot be read makes the verdict "not evaluated", with why.
 */
export function RetrainCriteriaVerdicts({
  modelId,
  candidateRunId,
  criteria,
}: {
  modelId: string
  candidateRunId: string | null
  criteria: RetrainCriterion[]
}) {
  const series = (
    population: 'new_data_holdout' | 'current_new_data_holdout',
  ): LabEventSource =>
    candidateRunId
      ? { kind: 'series', runId: candidateRunId, population }
      : { kind: 'unavailable', reason: 'no finished new version' }
  const candidate = useLabEventCount(modelId, series('new_data_holdout'))
  const current = useLabEventCount(modelId, series('current_new_data_holdout'))

  if (candidate.status === 'loading' || current.status === 'loading') {
    return (
      <p className="text-[10px] text-muted-foreground">Checking criteria…</p>
    )
  }
  const blank = { rmse: null, r2: null, mae: null, residualSd: null }
  const version = (s: typeof candidate) =>
    s.status === 'ready'
      ? { ...s.atEvents, residualSd: s.spreadsAtEvents.residualSd }
      : blank
  // The lab values are the same rows on both series — read from the new
  // version's, by the same lab-event rule.
  const figures = {
    candidate: version(candidate),
    current: version(current),
    targetSd:
      candidate.status === 'ready' ? candidate.spreadsAtEvents.targetSd : null,
  }
  const why =
    candidate.status === 'unavailable'
      ? candidate.reason
      : current.status === 'unavailable'
        ? current.reason
        : null

  return (
    <div className="space-y-1.5 rounded-md border border-border bg-muted/10 p-3">
      <p className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
        Your acceptance criteria, at lab events
      </p>
      {criteria.map(c => {
        const result = evaluateRetrainCriterion(c, figures)
        const label = retrainCriterionLabel(c)
        return (
          <p key={label} className="text-xs text-foreground">
            <span
              className={cn(
                'font-medium',
                CRITERION_VERDICT_CLASS[result.verdict],
              )}
            >
              {result.verdict === 'pass'
                ? 'Pass'
                : result.verdict === 'fail'
                  ? 'Fail'
                  : 'Not evaluated'}
            </span>
            {' — '}
            {label}: {fmt(result.left.value)} vs {fmt(result.right.value)}
            {result.verdict === 'not-evaluated' && why ? ` (${why})` : ''}
          </p>
        )
      })}
      <p className="text-[10px] text-muted-foreground">
        A stated result only — the retrain and Apply to Production are not
        blocked by it.
      </p>
    </div>
  )
}
