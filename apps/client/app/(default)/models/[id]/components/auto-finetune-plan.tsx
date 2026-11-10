'use client'

import { useEffect, useState } from 'react'
import { tuningGridService } from '@/services/tuning-grid'
import { isAlgorithm } from '@/lib/model-draft-hydration'
import { ALGORITHM_LABELS } from '@/store/model-pipeline'
import type { RetrainDataStrategy } from './retrain-data-strategy'

type Primitive = string | number | boolean | null

/** Only the primitive entries — the form a hyperparameter set is shown in. */
function primitiveEntries(hp: Record<string, unknown>): [string, Primitive][] {
  return Object.entries(hp).filter(
    (entry): entry is [string, Primitive] =>
      entry[1] === null ||
      typeof entry[1] === 'string' ||
      typeof entry[1] === 'number' ||
      typeof entry[1] === 'boolean',
  )
}

function formatHp(hp: Record<string, unknown>): string {
  const entries = primitiveEntries(hp)
  if (entries.length === 0) return 'defaults'
  return entries.map(([k, v]) => `${k} ${String(v)}`).join(' · ')
}

/** A variant that sets every one of its keys to the base's own value adds
 *  no fit — the server's search does not run it twice either. */
function sameAsBase(
  variant: Record<string, Primitive>,
  base: Record<string, unknown>,
): boolean {
  return Object.entries(variant).every(([k, v]) => base[k] === v)
}

/**
 * What Auto Finetune will run, stated before Start. Mirrors the server's
 * search (`expandSearchCandidates`): the current version's own settings
 * first, then the curated variants for its algorithm from the same
 * `tuning-grid` endpoint Custom Finetune's "Fill from" reads, sized to this
 * model (`modelId`).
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
  const [variants, setVariants] = useState<Array<
    Record<string, Primitive>
  > | null>(null)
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

  return (
    <div className="space-y-2 rounded-lg border border-border p-3">
      <p className="text-xs font-medium text-foreground">
        What Auto Finetune will run · {label}
      </p>

      {error ? (
        <p className="text-[11px] text-muted-foreground">
          Could not load the list of settings — {error}. Auto Finetune still
          runs the same search.
        </p>
      ) : variants === null ? (
        <p className="text-[11px] text-muted-foreground">Loading the plan…</p>
      ) : (
        <>
          <ol className="divide-y divide-border overflow-hidden rounded-md border border-border text-xs">
            <li className="flex gap-2 bg-muted/50 px-2.5 py-1.5">
              <span className="w-4 shrink-0 font-mono text-muted-foreground">
                1
              </span>
              <span className="min-w-0">
                Current settings{' '}
                <span className="font-mono text-[11px] break-words text-muted-foreground">
                  {formatHp(base)}
                </span>
              </span>
            </li>
            {extra.map((v, i) => (
              <li key={formatHp(v)} className="flex gap-2 px-2.5 py-1.5">
                <span className="w-4 shrink-0 font-mono text-muted-foreground">
                  {i + 2}
                </span>
                <span className="min-w-0">
                  Variant{' '}
                  <span className="font-mono text-[11px] break-words text-muted-foreground">
                    {formatHp(v)}
                  </span>
                </span>
              </li>
            ))}
          </ol>
          <p className="flex justify-between gap-2 rounded-md bg-primary/5 px-2.5 py-1.5 text-xs">
            <span className="text-muted-foreground">Total model fits</span>
            <span className="font-mono tabular-nums">
              {fits * perCandidate}
              {perCandidate > 1 && ` (${fits} × ${perCandidate} with CV)`}
            </span>
          </p>
          <p className="text-[11px] text-muted-foreground">
            Keeps the best by test RMSE.
            {strategy === 'NEW_DATA_ONLY' &&
              ' Under New data only the search is re-sized to the new rows when the retrain starts, so on a much smaller dataset it may try smaller settings than listed.'}
          </p>
        </>
      )}
    </div>
  )
}
