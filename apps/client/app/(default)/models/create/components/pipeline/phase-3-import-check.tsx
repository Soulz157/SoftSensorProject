'use client'

import { useState } from 'react'
import { useAtomValue } from 'jotai'
import { AlertTriangle, CheckCircle2, Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { useImportCheck } from '@/hooks/model/use-import-check'
import { formatBytes } from '@/lib/model-import-setup'
import { mpImportFileAtom, mpImportSetupAtom } from '@/store/model-import'

/** Share of the picked range skipped before scoring starts. */
const SKIP_MIN = 50
const SKIP_MAX = 95
const SKIP_DEFAULT = 50

/**
 * MODEL-IMPORT-005. Step 3 of the "Upload a model" path, in place of the
 * training configuration: there is nothing to train, so this shows what the
 * model will be scored against and runs the check.
 *
 * The check loads the file in an isolated container, refuses it with a reason
 * if it cannot be used, and otherwise scores it on the later part of the range.
 * Nothing is saved here: Save Model (Step 6) is still the only place a Model is
 * created.
 */
export function Phase3ImportCheck() {
  const file = useAtomValue(mpImportFileAtom)
  const setup = useAtomValue(mpImportSetupAtom)
  const check = useImportCheck()
  const [skipPct, setSkipPct] = useState(SKIP_DEFAULT)
  const running = check.status === 'training'

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-sm font-medium text-foreground">Check the model</h2>
        <p className="text-xs text-muted-foreground">
          The model is opened in an isolated container, checked against the tags
          you picked, and scored on your lab values.
        </p>
      </div>

      <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-[auto_1fr]">
        <dt className="text-xs text-muted-foreground">Model file</dt>
        <dd>
          {file ? `${file.fileName} (${formatBytes(file.sizeBytes)})` : '—'}
        </dd>
        <dt className="text-xs text-muted-foreground">Input tags</dt>
        <dd className="break-words">{setup.featureTags.join(', ') || '—'}</dd>
        <dt className="text-xs text-muted-foreground">Lab tag</dt>
        <dd>{setup.targetTag || '—'}</dd>
      </dl>

      <div className="max-w-sm space-y-1.5">
        <Label
          htmlFor="import-skip"
          className="text-xs font-medium text-foreground"
        >
          Skip the first {skipPct}% of the range, score the rest
        </Label>
        <input
          id="import-skip"
          type="range"
          min={SKIP_MIN}
          max={SKIP_MAX}
          step={5}
          value={skipPct}
          disabled={running}
          onChange={e => setSkipPct(Number(e.target.value))}
          className="w-full"
        />
        <p className="text-xs text-muted-foreground">
          The model was not trained here, so no rows are held back for training;
          the skipped part only keeps the scored window recent.
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <Button
          type="button"
          size="sm"
          disabled={running}
          onClick={() => void check.start(skipPct / 100)}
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
