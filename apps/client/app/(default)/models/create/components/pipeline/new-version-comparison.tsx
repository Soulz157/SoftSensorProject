'use client'

import { useAtomValue } from 'jotai'
import { GitCompare } from 'lucide-react'
import { useModelVersions } from '@/hooks/model/use-model-versions'
import { useLiveVersionComparison } from '@/hooks/model/use-live-version-comparison'
import {
  compareMetrics,
  compareWithCurrent,
  type ComparisonRow,
} from '@/lib/new-version-comparison'
import { formatMetric } from '@/lib/model-import-reference'
import { mpTargetModelAtom } from '@/store/model-import'
import { mpTrainingResultAtom } from '@/store/model-pipeline'
import { cn } from '@/lib/utils'

const LABELS = { r2: 'R²', rmse: 'RMSE', mae: 'MAE' } as const

function signed(value: number | null): string {
  if (value === null) return '—'
  return `${value > 0 ? '+' : ''}${formatMetric(value)}`
}

/**
 * MODEL-IMPORT-009. "Upload a new version" only: the checked upload beside
 * the version of the same model it would replace, so the choice to save (and
 * later promote) it is made against what is there now. Renders nothing outside
 * that mode, or until the upload has been scored.
 *
 * MODEL-IMPORT-010. Like for like where possible: the live version is scored on
 * the upload's own reference rows (its recipe replayed over them), and both are
 * measured on the identical rows and lab values. When that is not possible —
 * no live version, its inputs not in the reference, a sequence model — the card
 * falls back to each version's own figures and says why.
 */
export function NewVersionComparison() {
  const target = useAtomValue(mpTargetModelAtom)
  const result = useAtomValue(mpTrainingResultAtom)
  const { versions, loading, error } = useModelVersions(target?.id ?? null)
  const same = useLiveVersionComparison(
    target !== null && !!result?.metrics,
    result?.runId ?? null,
  )

  if (!target || !result?.metrics) return null
  if (same.loading) {
    return (
      <p className="text-xs text-muted-foreground" role="status">
        Scoring the live version of {target.name} on the same reference rows…
      </p>
    )
  }
  if (same.comparison?.comparable) {
    const c = same.comparison
    return (
      <ComparisonCard
        title={`Compared with ${target.name} v${c.version} (live) on the same ${c.rows.toLocaleString()} reference rows`}
        currentLabel={`v${c.version} (live)`}
        {...compareMetrics(c.current, c.upload)}
        note={`Both were scored on the identical rows and lab values${
          c.skippedRows
            ? `; ${c.skippedRows.toLocaleString()} row(s) were left out because one of the two could not score them`
            : ''
        }. Saving adds the upload as a staging version; v${c.version} stays live until you promote it.`}
      />
    )
  }
  const fallbackReason =
    same.comparison && !same.comparison.comparable
      ? same.comparison.reason
      : same.error
  if (loading) {
    return (
      <p className="text-xs text-muted-foreground" role="status">
        Loading the current version of {target.name}…
      </p>
    )
  }
  if (error) {
    return (
      <p className="text-xs text-muted-foreground">
        Could not load the current version to compare with ({error}).
      </p>
    )
  }
  const comparison = compareWithCurrent(
    versions,
    result.metrics as Record<string, unknown>,
  )
  if (!comparison) return null
  const { current } = comparison
  const currentLabel = `v${current.version}${current.stage === 'PRODUCTION' ? ' (live)' : ''}`
  return (
    <ComparisonCard
      title={`Compared with ${target.name} ${currentLabel}`}
      currentLabel={currentLabel}
      rows={comparison.rows}
      uploadWins={comparison.uploadWins}
      currentWins={comparison.currentWins}
      note={`${
        fallbackReason
          ? `Not compared on the same rows: ${fallbackReason} `
          : ''
      }${currentLabel} was scored on its own test data and this upload on its reference rows, so treat this as a guide. Saving adds the upload as a staging version; ${currentLabel} stays live until you promote it.`}
    />
  )
}

function ComparisonCard({
  title,
  currentLabel,
  rows,
  uploadWins,
  currentWins,
  note,
}: {
  title: string
  currentLabel: string
  rows: ComparisonRow[]
  uploadWins: number
  currentWins: number
  note: string
}) {
  const verdict =
    uploadWins > currentWins
      ? `This upload is better on ${uploadWins} of 3 metrics.`
      : currentWins > uploadWins
        ? `${currentLabel} is better on ${currentWins} of 3 metrics.`
        : 'Neither is clearly better.'
  return (
    <section
      aria-label={title}
      className="max-w-xl space-y-2 rounded-xl px-4 py-3 ring-1 ring-foreground/10"
    >
      <h3 className="flex items-center gap-1.5 text-xs font-medium text-foreground">
        <GitCompare className="h-3.5 w-3.5 text-muted-foreground" aria-hidden />
        {title}
      </h3>
      <table className="w-full text-sm">
        <caption className="sr-only">
          Current version and this upload, metric by metric
        </caption>
        <thead>
          <tr className="text-left text-xs text-muted-foreground">
            <th scope="col" className="py-1 font-normal">
              Metric
            </th>
            <th scope="col" className="py-1 text-right font-normal">
              {currentLabel}
            </th>
            <th scope="col" className="py-1 text-right font-normal">
              This upload
            </th>
            <th scope="col" className="py-1 text-right font-normal">
              Change
            </th>
          </tr>
        </thead>
        <tbody className="tabular-nums">
          {rows.map(row => (
            <tr key={row.metric} className="border-t border-border/60">
              <th scope="row" className="py-1 text-left font-medium">
                {LABELS[row.metric]}
              </th>
              <td className="py-1 text-right">
                {formatMetric(row.current ?? undefined)}
              </td>
              <td className="py-1 text-right">
                {formatMetric(row.upload ?? undefined)}
              </td>
              <td
                className={cn(
                  'py-1 text-right',
                  row.better === 'upload' &&
                    'text-emerald-600 dark:text-emerald-400',
                  row.better === 'current' && 'text-destructive',
                )}
              >
                {signed(row.delta)}
                {row.better && (
                  <span className="sr-only">
                    {row.better === 'upload' ? ' (better)' : ' (worse)'}
                  </span>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="text-xs font-medium text-foreground">{verdict}</p>
      <p className="text-xs text-muted-foreground">{note}</p>
    </section>
  )
}
