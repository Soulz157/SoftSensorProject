'use client'

import { useAtomValue } from 'jotai'
import { AlertTriangle, CheckCircle2, Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useImportCheck } from '@/hooks/model/use-import-check'
import { formatBytes } from '@/lib/model-import-setup'
import { formatMetric, REQUIRED_METRICS } from '@/lib/model-import-reference'
import {
  mpImportFileAtom,
  mpImportReferenceAtom,
  mpImportSetupAtom,
} from '@/store/model-import'
import { mpTrainingResultAtom } from '@/store/model-pipeline'
import { NewVersionComparison } from './new-version-comparison'

/** The server ignores the split for reference rows (every one is scored); it
 *  is sent only because the run contract carries one. */
const REFERENCE_SPLIT = 0.5

/**
 * MODEL-IMPORT-005. Step 3 of the "Upload a model" path, in place of the
 * training configuration: there is nothing to train, so this shows what the
 * model will be scored against and runs the check.
 *
 * The check loads the file in an isolated container, refuses it with a reason
 * if it cannot be used, and otherwise scores it on every reference row
 * (MODEL-IMPORT-007). The metrics the reference file reported are shown next to
 * the measured ones; the measured ones are what the model is saved and
 * monitored with. Nothing is saved here: Save Model (Step 6) is still the only
 * place a Model is created.
 */
export function Phase3ImportCheck() {
  const file = useAtomValue(mpImportFileAtom)
  const setup = useAtomValue(mpImportSetupAtom)
  const reference = useAtomValue(mpImportReferenceAtom)
  const result = useAtomValue(mpTrainingResultAtom)
  const check = useImportCheck()
  const running = check.status === 'training'
  const reported = reference?.summary.metrics ?? null
  const measured =
    check.status === 'done' && result?.metrics
      ? (result.metrics as Record<string, unknown>)
      : null

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-sm font-medium text-foreground">Check the model</h2>
        <p className="text-xs text-muted-foreground">
          The model is opened in an isolated container, checked against the
          reference file&apos;s tags, and scored on every reference row with a
          lab value.
        </p>
      </div>

      <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-[auto_1fr]">
        <dt className="text-xs text-muted-foreground">Model file</dt>
        <dd className="min-w-0 [overflow-wrap:anywhere]">
          {file ? `${file.fileName} (${formatBytes(file.sizeBytes)})` : '—'}
        </dd>
        <dt className="text-xs text-muted-foreground">Input tags</dt>
        <dd className="min-w-0 [overflow-wrap:anywhere]">
          {setup.featureTags.join(', ') || '—'}
        </dd>
        <dt className="text-xs text-muted-foreground">Lab tag</dt>
        <dd className="min-w-0 [overflow-wrap:anywhere]">
          {setup.targetTag || '—'}
        </dd>
      </dl>

      {reported && (
        <MetricsComparison reported={reported} measured={measured} />
      )}

      <div className="flex flex-wrap items-center gap-3">
        <Button
          type="button"
          size="sm"
          disabled={running}
          onClick={() => void check.start(REFERENCE_SPLIT)}
        >
          {running && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
          {check.status === 'idle' || running ? 'Check model' : 'Check again'}
        </Button>
        {running && (
          <span className="text-xs text-muted-foreground" role="status">
            {check.lastLog ?? 'Checking the model…'}
          </span>
        )}
        {check.status === 'done' && (
          <span className="flex items-center gap-1.5 text-xs text-emerald-600 dark:text-emerald-400">
            <CheckCircle2 className="h-3.5 w-3.5" aria-hidden />
            Scored. Continue to see the results.
          </span>
        )}
      </div>

      {check.status === 'done' && <NewVersionComparison />}

      {check.status === 'error' && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          <span>{check.error}</span>
        </div>
      )}
    </div>
  )
}

/** Reported (from the reference file) beside measured (by the check). */
function MetricsComparison({
  reported,
  measured,
}: {
  reported: Record<string, number>
  measured: Record<string, unknown> | null
}) {
  const keys = [
    ...REQUIRED_METRICS,
    ...Object.keys(reported).filter(
      k => !(REQUIRED_METRICS as readonly string[]).includes(k),
    ),
  ]
  const measuredValue = (key: string): number | undefined => {
    const v = measured?.[key]
    return typeof v === 'number' ? v : undefined
  }
  return (
    <div className="max-w-md space-y-1.5">
      <table className="w-full text-sm">
        <caption className="sr-only">Reported and measured metrics</caption>
        <thead>
          <tr className="text-left text-xs text-muted-foreground">
            <th scope="col" className="py-1 font-normal">
              Metric
            </th>
            <th scope="col" className="py-1 text-right font-normal">
              Reference file
            </th>
            <th scope="col" className="py-1 text-right font-normal">
              Measured here
            </th>
          </tr>
        </thead>
        <tbody className="tabular-nums">
          {keys.map(key => (
            <tr key={key} className="border-t border-border/60">
              <th scope="row" className="py-1 text-left font-medium">
                {key.toUpperCase()}
              </th>
              <td className="py-1 text-right">{formatMetric(reported[key])}</td>
              <td className="py-1 text-right">
                {measured ? formatMetric(measuredValue(key)) : '—'}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="text-xs text-muted-foreground">
        The model is saved and monitored with the measured figures. A large gap
        usually means the reference rows are not the data it was evaluated on.
      </p>
    </div>
  )
}
