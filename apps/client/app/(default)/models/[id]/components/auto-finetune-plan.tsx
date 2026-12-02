'use client'

import { useEffect, useState } from 'react'
import { AlertCircle } from 'lucide-react'
import { Skeleton } from '@/components/ui/skeleton'
import { tuningGridService } from '@/services/tuning-grid'
import { isAlgorithm } from '@/lib/model-draft-hydration'
import { finetuneStartingHyperparams } from '@/lib/retrain-finetune'
import { variantColumns } from '@/lib/tuning-preview'
import { ALGORITHM_LABELS, type HyperparamValue } from '@/store/model-pipeline'
import { AlgorithmReadout, FinetuneSection } from './finetune-parts'
import { FinetuneVariantTable } from './finetune-variant-table'
import type { RetrainDataStrategy } from './retrain-data-strategy'

type Variant = Record<string, HyperparamValue>

/** A variant that sets every one of its keys to the base's own value adds
 *  no fit — the server's search does not run it twice either. */
function sameAsBase(variant: Variant, base: Record<string, unknown>): boolean {
  return Object.entries(variant).every(([k, v]) => base[k] === v)
}

/**
 * What Auto Finetune will run, stated before Start. Mirrors the server's
 * search (`expandSearchCandidates`): the current version's own settings
 * first, then the curated variants for its algorithm from the same
 * `tuning-grid` endpoint Custom Finetune's "Fill from" reads, sized to this
 * model (`modelId`). Shown as the Create Model wizard shows a GridSearch: one
 * row per candidate, one column per hyperparameter the search varies.
 */
export function AutoFinetunePlan({
  modelId,
  algorithm,
  incumbentHyperparameters,
  strategy,
  cvFolds,
}: {
  modelId: string
  algorithm: string | null
  incumbentHyperparameters: Record<string, unknown> | null
  strategy: RetrainDataStrategy
  /** Folds in force (New data only), or null for none. */
  cvFolds: number | null
}) {
  const knownAlgorithm = algorithm && isAlgorithm(algorithm) ? algorithm : null
  const [variants, setVariants] = useState<Variant[] | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!knownAlgorithm) return
    let ignore = false
    void (async () => {
      try {
        // Unwrapped — this endpoint returns the DTO directly.
        const grid = await tuningGridService.get(
          knownAlgorithm,
          undefined,
          modelId,
        )
        if (ignore) return
        setVariants(grid.variants.slice(0, grid.maxVariantsPerJob))
        setError(null)
      } catch (err) {
        if (!ignore)
          setError(
            err instanceof Error ? err.message : 'Could not load the plan',
          )
      }
    })()
    return () => {
      ignore = true
    }
  }, [knownAlgorithm, modelId])

  if (!knownAlgorithm) return null

  const base = incumbentHyperparameters ?? {}
  const extra = (variants ?? []).filter(v => !sameAsBase(v, base))
  const fits = 1 + extra.length
  const perCandidate = cvFolds !== null ? cvFolds + 1 : 1
  const label = ALGORITHM_LABELS[knownAlgorithm]
  // The current row reads its own values, over the defaults the form shows.
  const current = finetuneStartingHyperparams(knownAlgorithm, base)
  const columns = variantColumns(knownAlgorithm, extra)

  return (
    <div className="space-y-4">
      <FinetuneSection
        title="Algorithm"
        description="Searches the current production algorithm's own curated hyperparameter shortlist and keeps the best result. No configuration needed."
      >
        <AlgorithmReadout label={label} />
      </FinetuneSection>

      <FinetuneSection
        title="Search plan"
        description="Like Find Best Parameters in Create Model: every row is one candidate fit, every column a hyperparameter the search changes. The first row is always the current version's own settings on the new data, so the result can show what the data changed and what the settings changed."
      >
        {error ? (
          <p
            role="status"
            className="flex items-start gap-2 rounded-lg bg-muted/40 px-3 py-2 text-xs text-muted-foreground"
          >
            <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
            Could not load the list of settings — {error}. Auto Finetune still
            runs the same search.
          </p>
        ) : variants === null ? (
          <div className="space-y-1.5" aria-label="Loading the plan">
            {Array.from({ length: 3 }, (_, i) => (
              <Skeleton key={i} className="h-8 w-full rounded-md" />
            ))}
          </div>
        ) : (
          <>
            {columns.length === 0 ? (
              <p className="rounded-lg bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
                Every curated variant equals the current settings, so the search
                runs the current settings only.
              </p>
            ) : (
              <FinetuneVariantTable
                algorithm={knownAlgorithm}
                label={`${label} search plan`}
                columns={columns}
                rows={[
                  { key: 'current', values: current, current: true },
                  ...extra.map((v, i) => ({ key: `v${i}`, values: v })),
                ]}
              />
            )}
            <div className="flex items-center justify-between gap-2 rounded-lg bg-muted/40 px-3 py-2 text-xs">
              <span className="text-muted-foreground">Total model fits</span>
              <span className="font-mono font-medium tabular-nums text-foreground">
                {fits * perCandidate}
                {perCandidate > 1 && (
                  <span className="font-normal text-muted-foreground">
                    {` (${fits} × ${perCandidate} with CV)`}
                  </span>
                )}
              </span>
            </div>
            <p className="text-[11px] text-muted-foreground">
              Keeps the best by test RMSE.
              {strategy === 'NEW_DATA_ONLY' &&
                ' Under New data only the search is re-sized to the new rows when the retrain starts, so on a much smaller dataset it may try smaller settings than listed.'}
            </p>
          </>
        )}
      </FinetuneSection>
    </div>
  )
}
