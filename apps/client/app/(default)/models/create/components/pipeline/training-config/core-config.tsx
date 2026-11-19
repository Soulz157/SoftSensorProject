'use client'

import { Fragment, useEffect, useState } from 'react'
import { X } from 'lucide-react'
import { Label } from '@/components/ui/label'
import { Slider } from '@/components/ui/slider'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { LOSS_OPTIONS } from '@/lib/training-config'
import {
  canonicalise,
  criterionEqual,
  criterionLabel,
  evaluateCriterion,
  isLegacyCriterion,
  lossAlignedMetric,
  NO_SD_FIGURES,
  operandLabel,
  operatorSymbol,
  pairLabel,
  pairsEqual,
  runBuilderOperands,
  runPartnersOf,
  runThresholdRefusal,
  type AcceptanceCriterion,
  type ComparisonCriterion,
  type ComparisonOperand,
  type ComparisonOperator,
  type ComparisonPair,
  type LegacyAcceptanceCriterion,
  type ThresholdCriterion,
} from '@/lib/acceptance-criteria'
import { CriteriaBuilder, type BuilderRight } from './criteria-builder'

/** Stable key for a run operand — the builder's select values. */
/** The SDs are read from a run's predictions, which this step has not
 *  fetched: both the error SD and the SD of lab values. */
const isSdMetric = (o: ComparisonOperand) =>
  o.metric === 'sd' || o.metric === 'target-sd'

function operandKeyOf(o: ComparisonOperand): string {
  return `${o.metric}:${o.source ?? '*'}`
}
import type { SourcedMetrics } from '@/lib/metric-source'
import { useArtifactHoldout } from '@/hooks/dataset/artifact/use-artifact-holdout'
import type { Algorithm } from '@/store/model-pipeline'
import { TargetVariableSelector } from './tag-variable-select'
import { CvFoldsField } from './cv-folds-field'
import { Button } from '@/components/ui/button'

interface Props {
  tags: string[]
  targetVariables: string[]
  onTargetChange: (tag: string[]) => void
  lossFunction: string
  onLossChange: (loss: string) => void
  trainTestSplit: number
  onSplitChange: (split: number) => void
  algorithms: Algorithm[]
  nSplits: number | undefined
  onNSplitsChange: (nSplits: number | undefined) => void
  datasetId: string | null
  artifactId: string | null
  hasArtifact: boolean
  maxAdmissibleK: number | null
  splitStatsLoading: boolean
  acceptanceCriteria: AcceptanceCriterion[]
  onAcceptanceCriteriaChange: (criteria: AcceptanceCriterion[]) => void
  currentRunMetrics: SourcedMetrics[] | null
}

export function CoreConfig({
  tags,
  targetVariables,
  onTargetChange,
  lossFunction,
  onLossChange,
  trainTestSplit,
  onSplitChange,
  algorithms,
  nSplits,
  onNSplitsChange,
  datasetId,
  artifactId,
  hasArtifact,
  maxAdmissibleK,
  splitStatsLoading,
  acceptanceCriteria,
  onAcceptanceCriteriaChange,
  currentRunMetrics,
}: Props) {
  const {
    holdout,
    loading: holdoutLoading,
    missing: holdoutMissing,
  } = useArtifactHoldout(
    hasArtifact ? datasetId : null,
    hasArtifact ? artifactId : null,
  )

  const hasHoldout = holdout !== null || holdoutMissing

  return (
    <div className="grid grid-cols-1 items-start gap-4 sm:grid-cols-2">
      {/* Target Variables */}
      <div className="space-y-1.5">
        <Label className="text-xs font-medium">
          Target variable <span className="text-destructive">*</span>
        </Label>
        <TargetVariableSelector
          tags={tags}
          targetVariables={targetVariables}
          onTargetChange={onTargetChange}
          disabled={tags.length === 0}
        />
        <div className={nSplits !== undefined ? 'opacity-50' : undefined}>
          <TrainTestSplit
            trainTestSplit={trainTestSplit}
            onSplitChange={onSplitChange}
          />
          {nSplits !== undefined && (
            <p className="mt-1.5 text-[11px] text-muted-foreground">
              Ignored — Cross-Validation below controls the split instead.
            </p>
          )}
        </div>
      </div>

      {/* Loss function + the criteria judged in its terms. One column, not
      two sections: the acceptance metric is chosen in the same breath as
      the objective, and the old placement (below Cross-Validation) put a
      screen of split controls between two decisions a user makes
      together. */}
      <div className="space-y-3 grid grid-cols-1 gap-3 ">
        <div className="space-y-1.5">
          {/* MODEL-FLOW-019-T37. The Label carried no `htmlFor`, so it named
              this control visually while being attached to nothing — the
              other inputs here have always been properly associated, and this
              one simply was not. Fixed rather than worked around in the test:
              a label-based query is the one that keeps working when these
              controls are reordered.

              The id is a literal rather than `useId()` because `CoreConfig`
              has exactly ONE production render site
              (phase-3-training-config.tsx). Two instances on a page would
              emit duplicate DOM ids and make a label query throw on the
              ambiguity — so if this component is ever rendered twice, switch
              to `useId()` here rather than uniquifying by hand. */}
          <Label htmlFor="loss-function" className="text-xs font-medium">
            Loss function
          </Label>
          <Select value={lossFunction} onValueChange={onLossChange}>
            <SelectTrigger id="loss-function" className="w-full cursor-pointer">
              {/* MODEL-FLOW-019-T37. A bare `SelectValue` renders NOTHING when
                  the value matches no item — which is how a default of 'mse',
                  never a `LOSS_OPTIONS` member, showed as an empty control
                  rather than as anything a reader could act on. Every write
                  path now passes through `normaliseLossFunction`, so this
                  placeholder should be unreachable; it is the backstop that
                  keeps the failure STATED rather than silent should a path be
                  added that does not. */}
              <SelectValue placeholder="Select a metric" />
            </SelectTrigger>
            <SelectContent>
              {LOSS_OPTIONS.map(opt => (
                <SelectItem
                  key={opt.value}
                  value={opt.value}
                  className="cursor-pointer"
                >
                  {opt.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <p className="text-[11px] text-muted-foreground">
            Ranks and displays runs by this metric (R² is shown beside it). Not
            sent to the trainer — the estimator&apos;s own objective is used.
          </p>
        </div>

        <AcceptanceCriteriaControl
          criteria={acceptanceCriteria}
          onChange={onAcceptanceCriteriaChange}
          hasHoldout={hasHoldout}
          holdoutLoading={holdoutLoading}
          lossFunction={lossFunction}
          currentRunMetrics={currentRunMetrics}
        />

        <CvControl
          hasHoldout={hasHoldout}
          holdoutLoading={holdoutLoading}
          algorithms={algorithms}
          nSplits={nSplits}
          onNSplitsChange={onNSplitsChange}
          maxAdmissibleK={maxAdmissibleK}
          splitStatsLoading={splitStatsLoading}
        />
      </div>
    </div>
  )
}

const SPLIT_PRESETS = [90, 80, 70, 60, 50] as const

// Exported for Custom Finetune (the retrain dialog), which reuses this
// control as-is rather than keeping a second split picker.
export function TrainTestSplit({
  trainTestSplit,
  onSplitChange,
}: {
  trainTestSplit: number
  onSplitChange: (split: number) => void
}) {
  const isPreset = (SPLIT_PRESETS as readonly number[]).includes(trainTestSplit)
  const [custom, setCustom] = useState(!isPreset)
  const value = custom ? 'custom' : String(trainTestSplit)

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <Label className="text-xs font-medium">Train / Test split</Label>
        <span className="font-mono text-xs tabular-nums text-muted-foreground">
          Train {trainTestSplit}% · Test {100 - trainTestSplit}%
        </span>
      </div>

      <ToggleGroup
        type="single"
        value={value}
        onValueChange={v => {
          if (!v) return
          if (v === 'custom') {
            setCustom(true)
            return
          }
          setCustom(false)
          onSplitChange(Number(v))
        }}
        className="flex flex-wrap justify-start gap-1.5"
      >
        {SPLIT_PRESETS.map(p => (
          <ToggleGroupItem
            key={p}
            value={String(p)}
            className="cursor-pointer h-8 rounded-md border border-border px-3 font-medium text-xs data-[state=on]:border-primary data-[state=on]:bg-primary/10 data-[state=on]:text-primary"
          >
            {p}:{100 - p}
          </ToggleGroupItem>
        ))}
        <ToggleGroupItem
          value="custom"
          className="cursor-pointer h-8 rounded-md border border-border px-3 font-medium text-xs data-[state=on]:border-primary data-[state=on]:bg-primary/10 data-[state=on]:text-primary"
        >
          Custom
        </ToggleGroupItem>
      </ToggleGroup>

      {custom && (
        <Slider
          min={50}
          max={95}
          step={5}
          value={[trainTestSplit]}
          onValueChange={vals => {
            const next = vals[0]
            if (next !== undefined) onSplitChange(next)
          }}
        />
      )}
    </div>
  )
}

const N_SPLITS_MIN = 3
const N_SPLITS_MAX = 10
const N_SPLITS_DEFAULT = 5

function hasSequenceAlgorithm(algorithms: Algorithm[]): boolean {
  return algorithms.some(a => a === 'lstm' || a === 'gru')
}

interface CvControlProps {
  hasHoldout: boolean
  holdoutLoading: boolean
  algorithms: Algorithm[]
  nSplits: number | undefined
  onNSplitsChange: (nSplits: number | undefined) => void
  maxAdmissibleK: number | null
  splitStatsLoading: boolean
}

function CvControl({
  hasHoldout,
  holdoutLoading,
  algorithms,
  nSplits,
  onNSplitsChange,
  maxAdmissibleK,
  splitStatsLoading,
}: CvControlProps) {
  const isSequence = hasSequenceAlgorithm(algorithms)

  const effectiveMax = Math.max(
    N_SPLITS_MIN,
    Math.min(N_SPLITS_MAX, maxAdmissibleK ?? N_SPLITS_MAX),
  )
  const checked = nSplits !== undefined

  let disabledReason: string | null = null
  if (isSequence) {
    disabledReason =
      'Not available for LSTM/GRU — they split by window, not by row.'
  } else if (algorithms.length > 1) {
    // MODEL-FLOW-016, kept 2026-10-14: CV fits one algorithm. The effect
    // below turns CV off the moment a second algorithm is added.
    disabledReason =
      'Cross-Validation fits one algorithm — remove the others to use it.'
  } else if (!holdoutLoading && !hasHoldout) {
    disabledReason =
      "This dataset has no validation holdout, so a CV run's model could " +
      'never be scored — pick a holdout when saving the dataset first.'
  } else if (
    !splitStatsLoading &&
    maxAdmissibleK !== null &&
    maxAdmissibleK < 2
  ) {
    disabledReason =
      `Too few distinct labelled values to support even 2 folds ` +
      `(admits at most ${maxAdmissibleK}).`
  }

  const disabled = disabledReason !== null

  useEffect(() => {
    if (disabled && checked) onNSplitsChange(undefined)
  }, [disabled, checked, onNSplitsChange])

  useEffect(() => {
    if (
      checked &&
      nSplits !== undefined &&
      maxAdmissibleK !== null &&
      maxAdmissibleK >= N_SPLITS_MIN &&
      nSplits > maxAdmissibleK
    ) {
      onNSplitsChange(maxAdmissibleK)
    }
  }, [checked, nSplits, maxAdmissibleK, onNSplitsChange])

  return (
    <CvFoldsField
      idPrefix="cv"
      nSplits={nSplits}
      onNSplitsChange={onNSplitsChange}
      min={N_SPLITS_MIN}
      max={effectiveMax}
      defaultK={N_SPLITS_DEFAULT}
      disabledReason={disabledReason}
      description={
        'k expanding time-ordered folds plus a refit, instead of ' +
        'one train/test cut — costs k+1 fits (a k=5 run fits 6 ' +
        'models) in exchange for a spread instead of a single ' +
        'number. Writes no predictions itself; score the saved ' +
        'model against the holdout afterward.'
      }
      rangeNote={
        maxAdmissibleK !== null && maxAdmissibleK < N_SPLITS_MAX
          ? ` — capped at ${maxAdmissibleK} by the distinct labelled values in this dataset`
          : undefined
      }
      costNote={k => `A k=${k} run fits ${k + 1} models.`}
    />
  )
}

/**
 * MODEL-FLOW-019-T12. A bare comparison — free operator, chosen operands,
 * no typed value. REVERSES T11's ratio-with-a-ceiling shape on the user's
 * own ground: no threshold is derivable from this system's data
 * (MODEL-FLOW-020-T03's own capacity ladder got three different orderings
 * of the same five settings). A pair is picked from `offerablePairs()`
 * (lib/acceptance-criteria.ts, itself derived — never hand-listed), and the
 * operator is a per-row `<`/`>` toggle with no numeric input anywhere.
 * Advisory only, committed on Apply like every other field in this file —
 * Step 4 marks candidates against these, never filters, hides, or blocks
 * on them (AC13). `Validate R² ≥ 0` is the one surviving number, and it is
 * a checkbox rather than a typed field (AC33).
 */
function AcceptanceCriteriaControl({
  criteria,
  onChange,
  hasHoldout,
  holdoutLoading,
  lossFunction,
  currentRunMetrics,
}: {
  criteria: AcceptanceCriterion[]
  onChange: (criteria: AcceptanceCriterion[]) => void
  hasHoldout: boolean
  holdoutLoading: boolean
  lossFunction: string
  currentRunMetrics: SourcedMetrics[] | null
}) {
  const noHoldout = !holdoutLoading && !hasHoldout

  const legacy = criteria.filter(
    isLegacyCriterion,
  ) as unknown as LegacyAcceptanceCriterion[]
  const current = criteria.filter(
    (c): c is AcceptanceCriterion => !isLegacyCriterion(c),
  )
  const comparisons = current.filter(
    (c): c is ComparisonCriterion => c.kind === 'comparison',
  )
  const r2Floor = current.find(c => c.kind === 'r2-floor')

  const thresholds = current.filter(
    (c): c is ThresholdCriterion => c.kind === 'threshold',
  )

  // The builder's left list, loss-aligned metric first — the figure a reader
  // most likely wants to judge against.
  const aligned = lossAlignedMetric(lossFunction)
  const operands = [...runBuilderOperands()].sort(
    (a, b) =>
      (aligned && a.metric === aligned ? 0 : 1) -
      (aligned && b.metric === aligned ? 0 : 1),
  )
  const byKey = (key: string) =>
    operands.find(o => operandKeyOf(o) === key) ?? null
  const toOption = (o: ComparisonOperand) => ({
    key: operandKeyOf(o),
    label: operandLabel(o),
  })
  const build = (
    leftKey: string,
    operator: ComparisonOperator,
    right: BuilderRight,
  ): AcceptanceCriterion | null => {
    const left = byKey(leftKey)
    if (!left) return null
    if (right.kind === 'number') {
      return { kind: 'threshold', left, operator, value: right.value }
    }
    const other = byKey(right.key)
    return other
      ? canonicalise({ kind: 'comparison', left, operator, right: other })
      : null
  }
  const has = (c: AcceptanceCriterion) =>
    current.some(existing => criterionEqual(existing, c))

  const removeThreshold = (c: ThresholdCriterion) =>
    onChange(current.filter(existing => !criterionEqual(existing, c)))

  const setComparison = (
    pair: ComparisonPair,
    operator: ComparisonOperator,
  ) => {
    const withoutThis = current.filter(
      c => !(c.kind === 'comparison' && pairsEqual(c, pair)),
    )
    onChange([
      ...withoutThis,
      canonicalise({
        kind: 'comparison',
        left: pair.left,
        operator,
        right: pair.right,
      }),
    ])
  }

  const removeComparison = (pair: ComparisonPair) => {
    onChange(
      current.filter(c => !(c.kind === 'comparison' && pairsEqual(c, pair))),
    )
  }

  const toggleR2Floor = (checked: boolean) => {
    const withoutFloor = current.filter(c => c.kind !== 'r2-floor')
    onChange(checked ? [...withoutFloor, { kind: 'r2-floor' }] : withoutFloor)
  }

  const clearLegacy = () => onChange(current)

  return (
    <div className="space-y-3 rounded-lg border border-border p-3">
      <div className="space-y-1">
        <Label className="text-xs font-medium">
          Acceptance criteria{' '}
          <span className="font-normal text-muted-foreground">
            (optional, advisory)
          </span>
        </Label>
        <p className="text-[11px] text-muted-foreground">
          Compare a metric with another figure of the same run or with a number
          you type (read in the metric’s own scale, no unit). Comparisons that
          always come out one way — MAE vs RMSE, an error below 0, R² above 1 —
          cannot be added. Step 4 marks each candidate against these, but never
          hides, filters, or blocks on them.
          {noHoldout &&
            ' This dataset has no validation holdout, so a holdout-sourced comparison has no figure to judge a candidate against yet.'}
        </p>
      </div>

      <label className="flex cursor-pointer items-center gap-2 text-xs">
        <input
          type="checkbox"
          checked={Boolean(r2Floor)}
          onChange={e => toggleR2Floor(e.target.checked)}
          className="h-3.5 w-3.5 cursor-pointer accent-foreground"
        />
        <span className="font-medium text-foreground">
          {criterionLabel({ kind: 'r2-floor' })}
        </span>
      </label>

      {comparisons.length > 0 && (
        <div className="grid grid-cols-[1fr_auto_auto] items-center gap-x-3 gap-y-1">
          {comparisons.map((criterion, i) => {
            const pair: ComparisonPair = criterion
            const involvesSd = isSdMetric(pair.left) || isSdMetric(pair.right)
            const evaluation =
              !involvesSd && currentRunMetrics
                ? evaluateCriterion(criterion, {
                    sourcedMetrics: currentRunMetrics,
                    // MODEL-FLOW-019-T33. Both populations absent, which is
                    // the truth for this surface — Step 3 fetches no
                    // predictions batch at all, which is why an SD-bearing
                    // pair is skipped above rather than evaluated.
                    sd: NO_SD_FIGURES,
                    holdoutAbsence: null,
                  })
                : null
            const preview = involvesSd
              ? "Current value shown per run in Step 4 — SDs aren't fetched here."
              : !evaluation ||
                  evaluation.left.value === null ||
                  evaluation.right.value === null
                ? 'No run yet to compute a value from.'
                : `${operandLabel(pair.left)} ${evaluation.left.value.toFixed(2)} · ${operandLabel(pair.right)} ${evaluation.right.value.toFixed(2)} — ${evaluation.verdict === 'pass' ? 'holds today' : 'does not hold today'}`
            return (
              <Fragment key={`${pairLabel(pair)}-${i}`}>
                <span className="text-xs font-medium text-foreground">
                  {operandLabel(pair.left)}
                </span>
                <ToggleGroup
                  type="single"
                  value={criterion.operator}
                  onValueChange={v =>
                    v && setComparison(pair, v as ComparisonOperator)
                  }
                  className="h-8"
                >
                  <ToggleGroupItem value="lt" className="h-8 px-2 text-xs">
                    {operatorSymbol('lt')}
                  </ToggleGroupItem>
                  <ToggleGroupItem value="gt" className="h-8 px-2 text-xs">
                    {operatorSymbol('gt')}
                  </ToggleGroupItem>
                </ToggleGroup>
                <span className="flex items-center gap-1 text-xs font-medium text-foreground">
                  {operandLabel(pair.right)}
                  <button
                    type="button"
                    onClick={() => removeComparison(pair)}
                    aria-label={`Remove ${pairLabel(pair)} criteria`}
                    className="cursor-pointer rounded-full p-1 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </span>
                <p className="col-span-3 -mt-1 text-[10px] text-muted-foreground">
                  {preview}
                </p>
              </Fragment>
            )
          })}
        </div>
      )}

      {thresholds.map(criterion => {
        const involvesSd = isSdMetric(criterion.left)
        const evaluation =
          !involvesSd && currentRunMetrics
            ? evaluateCriterion(criterion, {
                sourcedMetrics: currentRunMetrics,
                sd: NO_SD_FIGURES,
                holdoutAbsence: null,
              })
            : null
        const preview = involvesSd
          ? "Current value shown per run in Step 4 — SDs aren't fetched here."
          : !evaluation || evaluation.left.value === null
            ? 'No run yet to compute a value from.'
            : `${operandLabel(criterion.left)} ${evaluation.left.value.toFixed(2)} — ${evaluation.verdict === 'pass' ? 'holds today' : 'does not hold today'}`
        const label = criterionLabel(criterion)
        return (
          <div key={label} className="space-y-0.5">
            <div className="flex items-center justify-between gap-2 text-xs font-medium text-foreground">
              <span className="min-w-0 break-words">{label}</span>
              <button
                type="button"
                onClick={() => removeThreshold(criterion)}
                aria-label={`Remove ${label} criteria`}
                className="cursor-pointer rounded-full p-1 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
            <p className="text-[10px] text-muted-foreground">{preview}</p>
          </div>
        )
      })}

      <div className="space-y-1">
        <p className="text-[11px] font-medium text-foreground">Add criteria</p>
        <CriteriaBuilder
          idPrefix="run-criteria"
          leftOptions={operands.map(toOption)}
          partnersOf={key => {
            const left = byKey(key)
            return left ? runPartnersOf(left).map(toOption) : []
          }}
          numberRefusal={(key, n) => {
            const left = byKey(key)
            return left ? runThresholdRefusal(left, n) : 'Pick a metric.'
          }}
          isDuplicate={(key, operator, right) => {
            const c = build(key, operator, right)
            return c !== null && has(c)
          }}
          onAdd={(key, operator, right) => {
            const c = build(key, operator, right)
            if (c && !has(c)) onChange([...current, c])
          }}
        />
      </div>

      {legacy.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-muted/60 px-2 py-1.5">
          <p className="text-[10px] leading-relaxed text-muted-foreground">
            {legacy.length} threshold{legacy.length === 1 ? '' : 's'} set under
            a previous form {legacy.length === 1 ? 'is' : 'are'} no longer
            applied in Step 4.
          </p>
          <Button
            size="sm"
            variant="ghost"
            className="h-6 shrink-0 cursor-pointer px-2 text-[10px]"
            onClick={clearLegacy}
          >
            Clear
          </Button>
        </div>
      )}
    </div>
  )
}
