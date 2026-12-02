import type { ModelVersionRow } from '@/services/model-version'

/**
 * MODEL-IMPORT-009. An uploaded file that will become the next version of a
 * model, beside the version it would replace. Pure, so the Step 3 and Step 6
 * cards read one rule.
 */

export type ComparedMetric = 'r2' | 'rmse' | 'mae'

export interface ComparisonRow {
  metric: ComparedMetric
  current: number | null
  upload: number | null
  /** upload − current; null when either side is missing. */
  delta: number | null
  /** Which side is better on this metric; null when they cannot be compared
   *  or are equal. R² higher is better; RMSE and MAE lower. */
  better: 'upload' | 'current' | null
}

export interface VersionComparison {
  /** The version the upload is compared with: the live one, else the latest. */
  current: Pick<ModelVersionRow, 'version' | 'stage' | 'algorithm'>
  rows: ComparisonRow[]
  /** How many of the compared metrics favour each side. */
  uploadWins: number
  currentWins: number
}

const METRICS: ComparedMetric[] = ['r2', 'rmse', 'mae']
const HIGHER_IS_BETTER: Record<ComparedMetric, boolean> = {
  r2: true,
  rmse: false,
  mae: false,
}

const finite = (v: unknown): number | null =>
  typeof v === 'number' && Number.isFinite(v) ? v : null

/** The version a new one would replace: PRODUCTION, else the newest. */
export function versionToReplace(
  versions: readonly ModelVersionRow[],
): ModelVersionRow | null {
  return (
    versions.find(v => v.stage === 'PRODUCTION') ??
    [...versions].sort((a, b) => b.version - a.version)[0] ??
    null
  )
}

/** Metric by metric, which side is better, over whatever two metric sets. */
export function compareMetrics(
  current: Partial<Record<ComparedMetric, number | null>> | null,
  upload: Partial<Record<ComparedMetric, unknown>> | null,
): Pick<VersionComparison, 'rows' | 'uploadWins' | 'currentWins'> {
  const rows = METRICS.map((metric): ComparisonRow => {
    const was = finite(current?.[metric])
    const now = finite(upload?.[metric])
    if (was === null || now === null) {
      return { metric, current: was, upload: now, delta: null, better: null }
    }
    const delta = now - was
    const better =
      delta === 0
        ? null
        : delta > 0 === HIGHER_IS_BETTER[metric]
          ? 'upload'
          : 'current'
    return { metric, current: was, upload: now, delta, better }
  })
  return {
    rows,
    uploadWins: rows.filter(r => r.better === 'upload').length,
    currentWins: rows.filter(r => r.better === 'current').length,
  }
}

/** Each version's OWN figures: the live version on its test split, the upload
 *  on its reference rows. The fallback when they cannot share rows. */
export function compareWithCurrent(
  versions: readonly ModelVersionRow[],
  measured: Record<string, unknown> | null | undefined,
): VersionComparison | null {
  const current = versionToReplace(versions)
  if (!current || !measured) return null
  return {
    current: {
      version: current.version,
      stage: current.stage,
      algorithm: current.algorithm,
    },
    ...compareMetrics(current.metrics, measured),
  }
}
