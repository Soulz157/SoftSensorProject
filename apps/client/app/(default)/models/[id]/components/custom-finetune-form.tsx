'use client'

import { useEffect, useState } from 'react'
import { AlertCircle } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { AlgorithmReadout, FinetuneSection } from './finetune-parts'
import { FinetuneVariantTable } from './finetune-variant-table'
import { variantColumns } from '@/lib/tuning-preview'
import { tuningGridService } from '@/services/tuning-grid'
import { isAlgorithm } from '@/lib/model-draft-hydration'
import {
  finetuneStartingHyperparams,
  variantAsHyperparams,
} from '@/lib/retrain-finetune'
import { ALGORITHM_LABELS, type HyperparamValue } from '@/store/model-pipeline'
import { DynamicHyperparameters } from '@/app/(default)/models/create/components/pipeline/training-config/dynamic-hyperparameters'
import { TrainTestSplit } from '@/app/(default)/models/create/components/pipeline/training-config/core-config'

/**
 * Custom Finetune: the model wizard's own train/test split control and
 * hyperparameter table, reused as-is, for the current version's algorithm.
 *
 * The algorithm stays pinned to the current version's — the comparison this
 * retrain publishes needs a shared basis. The table opens on the current
 * version's own hyperparameters (over the full defaults), and the curated
 * variants Find Best Parameters searches (`tuningGridService`, sized to this
 * model via `modelId`) are offered as a "Fill from" shortcut above it rather
 * than as the only choices.
 *
 * The split is safe to change here: neither new-data strategy compares on it
 * (Existing + new data is scored on the current version's frozen test rows,
 * New data only on the validation window), so it only decides how much of
 * the training data is held back as this candidate's own test set.
 */
export function CustomFinetuneForm({
  algorithm,
  incumbentHyperparameters,
  hyperparameters,
  onChange,
  trainSplit,
  onTrainSplitChange,
  disabled,
  modelId,
}: {
  /** The current PRODUCTION version's algorithm — null while it has not
   *  loaded yet (`useModelRetrain().incumbent`). */
  algorithm: string | null
  /** The current version's own hyperparameters, the table's starting point. */
  incumbentHyperparameters: Record<string, unknown> | null
  hyperparameters: Record<string, HyperparamValue> | null
  onChange: (hyperparameters: Record<string, HyperparamValue>) => void
  /** Train share as a percent (50–95), the wizard control's own unit. */
  trainSplit: number
  onTrainSplitChange: (percent: number) => void
  disabled?: boolean
  /** MODEL-FLOW-024. Sizes the curated variants to this model's own data. */
  modelId?: string
}) {
  const knownAlgorithm = algorithm && isAlgorithm(algorithm) ? algorithm : null
  const [variants, setVariants] = useState<
    Array<Record<string, HyperparamValue>>
  >([])
  const [variantsError, setVariantsError] = useState<string | null>(null)
  const [sized, setSized] = useState(false)
  // Which variant last filled the table, said under it until the next fill.
  const [filledFrom, setFilledFrom] = useState<number | null>(null)

  // Opens on the current version's own values — once, the first time the
  // algorithm is known, so an operator's edits are never overwritten.
  useEffect(() => {
    if (knownAlgorithm && !hyperparameters) {
      onChange(
        finetuneStartingHyperparams(knownAlgorithm, incumbentHyperparameters),
      )
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [knownAlgorithm])

  useEffect(() => {
    if (!knownAlgorithm) return
    let ignore = false
    void (async () => {
      try {
        // Unwrapped — this endpoint returns the DTO directly, with no
        // `{data}` envelope (see `tuningGridService`'s own note).
        const grid = await tuningGridService.get(
          knownAlgorithm,
          undefined,
          modelId,
        )
        if (ignore) return
        setVariants(grid.variants)
        setSized(grid.sized)
      } catch (err) {
        // The shortcut is optional — the table works without it — so its
        // failure is stated beside it, never in place of the form.
        if (!ignore)
          setVariantsError(
            err instanceof Error ? err.message : 'Could not load variants',
          )
      }
    })()
    return () => {
      ignore = true
    }
  }, [knownAlgorithm, modelId])

  if (!algorithm) {
    return (
      <p className="text-sm text-muted-foreground">
        Waiting for the current production version…
      </p>
    )
  }

  if (!knownAlgorithm) {
    return (
      <p className="text-sm text-muted-foreground">
        {algorithm} has no editable hyperparameters here — use Auto Finetune
        instead.
      </p>
    )
  }

  return (
    // A native fieldset disables every control inside it — inputs, checkboxes
    // and the select triggers — without the shared table growing a prop.
    <fieldset disabled={disabled} className="min-w-0 space-y-4">
      <FinetuneSection
        title="Algorithm & hyperparameters"
        description="Opens on the current version's own settings. Edit them, or fill the table from one of the curated variants."
      >
        <AlgorithmReadout label={ALGORITHM_LABELS[knownAlgorithm]} />

        <div className="space-y-2">
          <div className="space-y-0.5">
            <p className="text-xs font-medium text-foreground">
              Fill from a variant
            </p>
            <p className="text-[11px] text-muted-foreground">
              {variantsError
                ? 'The curated variants could not be loaded; the table below still works.'
                : variants.length === 0
                  ? 'No curated variants'
                  : 'Pick one to fill the table below'}
            </p>
          </div>
          {variantsError ? (
            <p className="flex items-start gap-2 rounded-lg bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
              <AlertCircle
                className="mt-0.5 h-3.5 w-3.5 shrink-0"
                aria-hidden
              />
              {variantsError}
            </p>
          ) : (
            variants.length > 0 && (
              // Laid out like the wizard's GridSearch table: one row per
              // variant, one column per hyperparameter the variants change,
              // the table's current values first for comparison.
              <FinetuneVariantTable
                algorithm={knownAlgorithm}
                label={`${ALGORITHM_LABELS[knownAlgorithm]} curated variants`}
                actionLabel="Fill"
                columns={variantColumns(knownAlgorithm, variants)}
                rows={[
                  ...(hyperparameters
                    ? [
                        {
                          key: 'current',
                          values: hyperparameters,
                          current: true,
                        },
                      ]
                    : []),
                  ...variants.map((variant, i) => ({
                    key: `v${i}`,
                    values: variant,
                    action: (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="h-7 px-2 text-xs"
                        disabled={disabled}
                        aria-label={`Fill the table from variant ${i + 1}`}
                        onClick={() => {
                          onChange(
                            variantAsHyperparams(knownAlgorithm, variant),
                          )
                          setFilledFrom(i + 1)
                        }}
                      >
                        Fill
                      </Button>
                    ),
                  })),
                ]}
              />
            )
          )}
          {filledFrom !== null && (
            <p role="status" className="text-[11px] text-muted-foreground">
              Filled from variant {filledFrom}. Edit any value below.
            </p>
          )}
          {/* MODEL-FLOW-024. Said only when the list really differs from the
              general one (`sized`, read off array identity server-side). */}
          {sized && (
            <p className="text-[11px] text-muted-foreground">
              Sized to this model’s own data, so these differ from the general
              list.
            </p>
          )}
        </div>

        {hyperparameters && (
          <DynamicHyperparameters
            algorithm={knownAlgorithm}
            hyperparameters={hyperparameters}
            onChange={(key, value) =>
              onChange({ ...hyperparameters, [key]: value })
            }
          />
        )}
      </FinetuneSection>

      <FinetuneSection
        title="Core configuration"
        description="How much of the training data this candidate holds back as its own test set. The comparison with the current version is not made on this split."
      >
        <TrainTestSplit
          trainTestSplit={trainSplit}
          onSplitChange={onTrainSplitChange}
        />
      </FinetuneSection>
    </fieldset>
  )
}
