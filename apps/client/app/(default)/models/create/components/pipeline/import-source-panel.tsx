'use client'

import { useRef, useState } from 'react'
import {
  Database,
  Download,
  FileJson,
  FileUp,
  Info,
  Loader2,
  RotateCw,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { CalendarDateTimePicker } from '@/components/calendar-date-time-picker'
import { SourceCard } from '@/app/(default)/data-studio/create/components/data-source-picker'
import { useDataSources } from '@/hooks/use-data-sources'
import { useImportInspection } from '@/hooks/model/use-import-inspection'
import { useTagResolution } from '@/hooks/dataset/use-tag-resolution'
import { CalculatedInputs } from './calculated-inputs'
import { CheckPeriodSection } from './check-period-section'
import { ModelReadStatus } from './model-read-status'
import { Skeleton } from '@/components/ui/skeleton'
import { looksLikePiPoint } from '@/lib/import-formulas'
import type { UseModelImportResult } from '@/hooks/model/use-model-import'
import {
  formatBytes,
  inputKnowledge,
  type InputKnowledge,
} from '@/lib/model-import-setup'
import {
  type ReferenceForm,
  formatMetric,
  formatPeriod,
  isEngineeredName,
  referenceInputsProblem,
  referenceTemplate,
} from '@/lib/model-import-reference'
import { MODEL_FILE_EXTENSIONS, MODEL_RUNTIME } from '@/services/model-import'

interface Props {
  imp: UseModelImportResult
  /** For saved formulas and feature-preset suggestions (MODEL-IMPORT-018). */
  workspaceId?: string
}

/** One card's heading: icon, title, and what the card is for. Same shape as
 *  the Data Studio fetch cards (Interval, Historical Fetch Settings). */
function CardHeading({
  icon: Icon,
  title,
  hint,
}: {
  icon: typeof Database
  title: string
  hint?: string
}) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Icon className="h-4 w-4 text-muted-foreground" aria-hidden />
      <p className="text-sm font-medium text-foreground">{title}</p>
      {hint && <span className="text-xs text-muted-foreground">{hint}</span>}
    </div>
  )
}

// relative: each card holds a hidden (`sr-only`, absolutely positioned) file
// input. Without a positioned ancestor inside the page's scroll box it is
// placed against <main> instead, gives <main> a second scroll range, and the
// whole wizard slides up when the page scroll ends, leaving blank space.
const CARD =
  'relative space-y-3 rounded-xl bg-card p-4 ring-1 ring-foreground/10'

/**
 * MODEL-IMPORT-005/007. Step 1 of the "Upload a model" path, in place of the
 * dataset picker: the model file, the PI source its live inputs are read from
 * once deployed, and its reference file.
 *
 * Nothing is fetched here. The reference file names the input and lab tags,
 * carries the readings the model is scored on and the metrics its trainer
 * reported; "Use reference file" saves those rows as the import dataset. Only
 * PI sources are listed — the ones a deployed model can read live. The model
 * file is stored as bytes and is not opened until the check in Step 3.
 */
export function ImportSourcePanel({ imp, workspaceId = '' }: Props) {
  const { setup, file, busy, error } = imp
  const { sources, loading: sourcesLoading } = useDataSources()
  const piSources = sources.filter(s => s.type === 'aveva')
  const fileInput = useRef<HTMLInputElement>(null)

  // What the isolated container read from the file: names, a count, or
  // nothing yet. It decides whether the user has an order to get right.
  const inspection = useImportInspection()
  const knowledge = inputKnowledge(file?.inspection)
  const inspectionError =
    file?.inspection?.status === 'FAILED'
      ? (file.inspection.error ?? 'The reason was not recorded.')
      : inspection.timedOut
        ? 'Reading it took too long.'
        : null

  return (
    <div className="space-y-4">
      {/* ── Model file ─────────────────────────────────────────────────── */}
      <div className={CARD}>
        <CardHeading
          icon={FileUp}
          title="Model file"
          hint={MODEL_FILE_EXTENSIONS.join(', ')}
        />
        <div className="flex flex-wrap items-center gap-3">
          {file ? (
            <p className="flex min-w-0 flex-1 items-baseline gap-2 text-sm text-foreground">
              <span className="min-w-0 truncate" title={file.fileName}>
                {file.fileName}
              </span>
              <span className="shrink-0 font-mono text-xs text-muted-foreground">
                {formatBytes(file.sizeBytes)}
              </span>
            </p>
          ) : (
            <p className="min-w-0 flex-1 text-sm text-muted-foreground">
              A scikit-learn Pipeline saved with joblib or pickle. It takes the
              raw tag values and does its own scaling.
            </p>
          )}
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={busy !== null}
            onClick={() => fileInput.current?.click()}
          >
            {busy === 'upload' ? (
              <Loader2 className="mr-2 h-3.5 w-3.5 animate-spin" />
            ) : (
              <FileUp className="mr-2 h-3.5 w-3.5" />
            )}
            {file ? 'Replace file' : 'Choose file'}
          </Button>
          <input
            ref={fileInput}
            type="file"
            accept={MODEL_FILE_EXTENSIONS.join(',')}
            className="sr-only"
            aria-label="Model file"
            onChange={e => {
              const picked = e.target.files?.[0]
              // Reset so choosing the same file again still fires `change`.
              e.target.value = ''
              if (picked) void imp.uploadFile(picked)
            }}
          />
        </div>
        {/* The isolated container reading which inputs the file expects:
            animated while it runs, then what it found or why not. Keyed by
            file, so a replaced file starts its own elapsed count. */}
        {file && (
          <ModelReadStatus
            key={file.id}
            inspecting={inspection.inspecting}
            knowledge={knowledge}
            error={inspectionError}
          />
        )}
        {/* The version requirement, stated before the upload: a file saved
            with another scikit-learn is refused at the check. */}
        <div
          role="note"
          aria-label="Required library versions"
          className="flex items-start gap-2 rounded-lg bg-muted/50 px-3 py-2"
        >
          <Info
            className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground"
            aria-hidden
          />
          <div className="min-w-0 space-y-1 text-xs">
            <p className="text-foreground">
              Save the model with{' '}
              <span className="font-mono font-medium">
                scikit-learn {MODEL_RUNTIME['scikit-learn']}
              </span>
              . A file saved with another version is refused when the model is
              checked.
            </p>
            <p className="text-muted-foreground">
              The file can be the fitted model or Pipeline, or a bundle
              dictionary holding it under{' '}
              <span className="font-mono">pipeline</span> (its{' '}
              <span className="font-mono">features_input</span> gives the input
              order).
            </p>
            <p className="text-muted-foreground">
              Also matches this platform:{' '}
              <span className="font-mono">
                Python {MODEL_RUNTIME.python} · xgboost {MODEL_RUNTIME.xgboost}{' '}
                · lightgbm {MODEL_RUNTIME.lightgbm} · numpy{' '}
                {MODEL_RUNTIME.numpy} · pandas {MODEL_RUNTIME.pandas}
              </span>
            </p>
          </div>
        </div>
        <p className="text-[11px] text-muted-foreground">
          Stored as is and only opened in an isolated container when the model
          is checked. An administrator approves it before it can go live.
        </p>
      </div>

      {/* ── Data source ────────────────────────────────────────────────── */}
      <div className={CARD}>
        <CardHeading
          icon={Database}
          title="Data source"
          hint="Where the deployed model reads its input tags live"
        />
        {sourcesLoading ? (
          <p className="text-xs text-muted-foreground">Loading sources…</p>
        ) : piSources.length === 0 ? (
          <p className="text-xs text-muted-foreground">
            No PI data source is connected yet. Add one in Data Sources.
          </p>
        ) : (
          <div
            role="radiogroup"
            aria-label="Data source"
            className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3"
          >
            {piSources.map(s => (
              <SourceCard
                key={s.id}
                source={s}
                selected={setup.sourceId === s.id}
                onSelect={() => {
                  if (setup.sourceId === s.id) return
                  // The reference file's tags stay; they are checked against
                  // the newly picked source below.
                  imp.updateSetup({ sourceId: s.id })
                }}
              />
            ))}
          </div>
        )}
      </div>

      {setup.sourceId && (
        <ReferenceCard
          imp={imp}
          workspaceId={workspaceId}
          knowledge={knowledge}
          inspecting={inspection.inspecting}
        />
      )}

      {/* Before a source is picked the reference card is not shown, so an
          upload error has to surface here. */}
      {!setup.sourceId && error && (
        <p role="alert" className="text-[11px] text-destructive">
          {error}
        </p>
      )}
    </div>
  )
}

/**
 * MODEL-IMPORT-007. The reference file: picked, read in the browser, its tags
 * checked against the model file and the source, then sent as the import
 * dataset.
 */
function ReferenceCard({
  imp,
  workspaceId,
  knowledge,
  inspecting,
}: {
  imp: UseModelImportResult
  workspaceId: string
  knowledge: InputKnowledge
  inspecting: boolean
}) {
  const { setup, reference, busy, error, problem, datasetReady } = imp
  const jsonInput = useRef<HTMLInputElement>(null)
  const summary = reference?.summary ?? null
  const building = busy === 'dataset'

  // MODEL-IMPORT-014. What is read from PI: the raw tags behind the inputs
  // (equal to the inputs when there is no recipe), never the feature names.
  const tags = summary ? [...summary.rawTags, summary.target] : []
  const resolution = useTagResolution(tags, [setup.sourceId])
  const notOnSource = resolution.error ? [] : resolution.notFound
  // Found only under another letter case: the live fetch names the column the
  // way PI spells it, so the model would not find its input.
  const caseOnly = tags.flatMap(name => {
    const actual = resolution.resolved.get(name)?.actualName
    return actual && actual !== name ? [`${name} (PI: ${actual})`] : []
  })
  // MODEL-IMPORT-018. Names that are not PI tags need a formula: an input
  // given as a description ("Total feed to headers (FI001+FI003)"), or the
  // base of an engineered input ("Total gas feed flow" behind
  // "Total gas feed flow_rmean24h"). A missing name that looks like a PI
  // point (FI001.PV) stays a "not found" error: it is a tag, not a formula.
  // Names already given a formula stay listed so they can be corrected.
  const formulaNames = (reference?.reference.features ?? []).flatMap(f =>
    f.kind === 'formula' && f.output ? [f.output] : [],
  )
  const calculated = summary
    ? [
        ...new Set([
          ...formulaNames,
          ...notOnSource.filter(
            n =>
              n !== summary.target &&
              (summary.inputs.includes(n) || !looksLikePiPoint(n)),
          ),
        ]),
      ]
    : []
  const missingBase = notOnSource.filter(n => !calculated.includes(n))
  const inputsProblem = summary
    ? referenceInputsProblem(summary.inputs, knowledge)
    : null
  const blocked =
    problem ??
    inputsProblem ??
    (notOnSource.length || caseOnly.length ? 'tags' : null)

  const downloadTemplate = () => {
    const url = URL.createObjectURL(
      new Blob([referenceTemplate()], { type: 'application/json' }),
    )
    const a = document.createElement('a')
    a.href = url
    a.download = 'model-reference.template.json'
    a.click()
    URL.revokeObjectURL(url)
  }

  return (
    <div className={CARD}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <CardHeading
          icon={FileJson}
          title="Reference file"
          hint="The tags, the readings the model is scored on, and its metrics"
        />
        <Button
          type="button"
          size="sm"
          variant="ghost"
          className="h-7 text-xs"
          onClick={downloadTemplate}
        >
          <Download className="mr-1.5 h-3.5 w-3.5" />
          Download template
        </Button>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        {summary ? (
          <p className="min-w-0 flex-1 truncate text-sm text-foreground">
            {summary.fileName}
          </p>
        ) : (
          <p className="min-w-0 flex-1 text-sm text-muted-foreground">
            A JSON file from whoever trained the model: its input and lab tags,
            the reference readings, and the metrics they measured.
          </p>
        )}
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={busy !== null}
          onClick={() => jsonInput.current?.click()}
        >
          <FileJson className="mr-2 h-3.5 w-3.5" />
          {summary ? 'Replace file' : 'Choose file'}
        </Button>
        <input
          ref={jsonInput}
          type="file"
          accept=".json,application/json"
          className="sr-only"
          aria-label="Reference file"
          onChange={e => {
            const picked = e.target.files?.[0]
            e.target.value = ''
            if (picked) void imp.loadReference(picked)
          }}
        />
      </div>

      <ReferenceFormSection
        imp={imp}
        knowledge={knowledge}
        inspecting={inspecting}
      />

      <CheckPeriodSection imp={imp} />

      {summary && (
        <dl className="grid gap-x-6 gap-y-1.5 text-sm sm:grid-cols-[auto_1fr]">
          <dt className="text-xs text-muted-foreground">Input tags</dt>
          <dd className="min-w-0 font-mono text-xs [overflow-wrap:anywhere]">
            {summary.inputs.join(', ')}
          </dd>
          {summary.featureCount > 0 && (
            <>
              <dt className="text-xs text-muted-foreground">Features</dt>
              <dd className="text-xs">
                {summary.featureCount} computed by the platform from{' '}
                <span className="font-mono [overflow-wrap:anywhere]">
                  {summary.rawTags.join(', ')}
                </span>
              </dd>
            </>
          )}
          {/* MODEL-IMPORT-023. Where each input's drift baseline comes
              from. Drift is graded by the range ends only, so a range the
              file states needs no reading from PI at all. */}
          <dt className="text-xs text-muted-foreground">Drift range</dt>
          <dd className="text-xs">
            {driftRangeText(
              summary.inputs,
              reference?.reference.ranges,
              summary.period ? 'the check period' : 'the reference rows',
            )}
          </dd>
          <dt className="text-xs text-muted-foreground">Lab tag</dt>
          <dd className="min-w-0 font-mono text-xs [overflow-wrap:anywhere]">
            {summary.target}
          </dd>
          {summary.period ? (
            <>
              <dt className="text-xs text-muted-foreground">
                Evaluation period
              </dt>
              <dd className="text-xs tabular-nums">
                {formatPeriod(summary.period)}
                {summary.interval ? ` · every ${summary.interval}` : ''}
                <span className="block text-[11px] text-muted-foreground">
                  Read from this data source when you use the file.
                </span>
              </dd>
            </>
          ) : (
            <>
              <dt className="text-xs text-muted-foreground">Rows</dt>
              <dd className="text-xs tabular-nums">
                {(summary.rowCount ?? 0).toLocaleString()} (
                {(summary.labelledCount ?? 0).toLocaleString()} with a lab
                value)
              </dd>
            </>
          )}
          {summary.metrics && (
            <>
              <dt className="text-xs text-muted-foreground">
                Reported metrics
              </dt>
              <dd className="text-xs tabular-nums">
                {Object.entries(summary.metrics)
                  .map(([k, v]) => `${k.toUpperCase()} ${formatMetric(v)}`)
                  .join(' · ')}
              </dd>
            </>
          )}
        </dl>
      )}

      {inputsProblem && (
        <p role="alert" className="text-[11px] text-destructive">
          {inputsProblem}
        </p>
      )}
      {summary && calculated.length > 0 && (
        <CalculatedInputs
          imp={imp}
          workspaceId={workspaceId}
          names={calculated}
        />
      )}
      {missingBase.length > 0 && (
        <p role="alert" className="text-[11px] text-destructive">
          Not found on this data source: {missingBase.slice(0, 8).join(', ')}
          {missingBase.length > 8 ? ' and more' : ''}. The deployed model reads
          these tags live, so they must exist with exactly this name.
        </p>
      )}
      {caseOnly.length > 0 && (
        <p role="alert" className="text-[11px] text-destructive">
          Spelled differently on this data source:{' '}
          {caseOnly.slice(0, 8).join(', ')}. Use exactly the PI name, letter
          case included.
        </p>
      )}
      {resolution.error && summary && (
        <p className="text-[11px] text-muted-foreground">
          Could not confirm the tags on this source ({resolution.error}).
        </p>
      )}

      <Button
        className="w-full"
        variant={datasetReady ? 'outline' : 'default'}
        disabled={blocked !== null || busy !== null || resolution.loading}
        onClick={() => void imp.prepareDataset()}
      >
        {building ? (
          <>
            <Loader2 className="mr-2 h-4 w-4 animate-spin" />
            {summary?.period
              ? 'Reading the period from PI…'
              : 'Saving reference data…'}
          </>
        ) : (
          <>
            {datasetReady ? (
              <RotateCw className="mr-2 h-4 w-4" />
            ) : (
              <FileUp className="mr-2 h-4 w-4" />
            )}
            {datasetReady
              ? 'Use again'
              : summary?.period
                ? 'Read the period from PI'
                : 'Use reference file'}
          </>
        )}
      </Button>

      {error ? (
        <p role="alert" className="text-[11px] text-destructive">
          {error}
        </p>
      ) : datasetReady ? (
        <p
          role="status"
          className="text-[11px] text-emerald-600 dark:text-emerald-400"
        >
          Reference data saved. Continue to review it.
        </p>
      ) : problem ? (
        <p className="text-[11px] text-muted-foreground">{problem}</p>
      ) : null}
    </div>
  )
}

const INTERVALS = ['1m', '5m', '15m', '1h'] as const

const pad2 = (n: number) => String(n).padStart(2, '0')
/** Local wall-clock `yyyy-MM-ddTHH:mm`, the form the date pickers use. */
function stamp(d: Date): string {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}T${pad2(d.getHours())}:${pad2(d.getMinutes())}`
}

/**
 * MODEL-IMPORT-012. No reference file: the same fields on the page. The
 * inputs come from the model file when it recorded its names; the lab tag,
 * the evaluation period and the interval are picked here. The values are
 * checked by the reference file's own rules and used exactly like one.
 */
function ReferenceFormSection({
  imp,
  knowledge,
  inspecting = false,
}: {
  imp: UseModelImportResult
  knowledge: InputKnowledge
  /** The model's input names are still being read. */
  inspecting?: boolean
}) {
  const [open, setOpen] = useState(false)
  const fromModel = knowledge.kind === 'names' ? knowledge.names : null
  const [form, setForm] = useState<ReferenceForm>({
    inputs: [],
    target: '',
    start: '',
    end: '',
    interval: '5m',
  })
  const [inputsText, setInputsText] = useState('')
  const [bounds] = useState(() => {
    const now = new Date()
    const earliest = new Date(now)
    earliest.setFullYear(now.getFullYear() - 10)
    return { min: stamp(earliest), max: stamp(now) }
  })
  const disabled = imp.busy !== null
  const inputs =
    fromModel ??
    inputsText
      .split(/[\n,;\t]+/)
      .map(t => t.trim())
      .filter(Boolean)
  const ready =
    inputs.length > 0 && form.target.trim() !== '' && !!form.start && !!form.end

  if (!open) {
    return (
      <button
        type="button"
        className="text-left text-xs font-medium text-primary underline-offset-2 hover:underline"
        onClick={() => setOpen(true)}
      >
        No reference file? Fill in the lab tag and period here instead.
      </button>
    )
  }

  return (
    <div
      role="group"
      aria-label="Fill in instead of a file"
      className="space-y-3 rounded-lg p-3 ring-1 ring-foreground/10"
    >
      <p className="text-xs text-muted-foreground">
        The platform reads these tags from the data source over the period, the
        same as with a reference file. Reported metrics are optional and left
        out here.
      </p>

      <div className="grid gap-1.5">
        <Label htmlFor="ref-form-inputs" className="text-xs">
          Input tags
        </Label>
        {fromModel ? (
          <p
            id="ref-form-inputs"
            className="font-mono text-xs text-foreground [overflow-wrap:anywhere]"
          >
            {fromModel.join(', ')}
            <span className="block font-sans text-[11px] text-muted-foreground">
              Read from the model file.
              {fromModel.some(isEngineeredName) &&
                ' Engineered features (lag, rolling, diff, minus) are computed by the platform from their base tags; pick the interval the model was trained on.'}
            </span>
          </p>
        ) : inspecting ? (
          <div
            id="ref-form-inputs"
            aria-busy="true"
            className="space-y-1.5 rounded-md border border-input p-2"
          >
            <Skeleton className="h-3 w-4/5" />
            <Skeleton className="h-3 w-3/5" />
            <Skeleton className="h-3 w-2/3" />
            <span className="block text-[11px] text-muted-foreground">
              Reading the input names from the model…
            </span>
          </div>
        ) : (
          <>
            <Textarea
              id="ref-form-inputs"
              rows={3}
              className="font-mono text-xs"
              placeholder="One PI tag per line, in the order the model was trained on"
              value={inputsText}
              disabled={disabled}
              onChange={e => setInputsText(e.target.value)}
            />
            {knowledge.kind === 'count' && (
              <span className="text-[11px] text-muted-foreground">
                The model expects {knowledge.count} input(s) and recorded no
                names, so give them in its training order.
              </span>
            )}
          </>
        )}
      </div>

      <div className="grid gap-1.5">
        <Label htmlFor="ref-form-target" className="text-xs">
          Lab tag (what the model predicts)
        </Label>
        <Input
          id="ref-form-target"
          className="h-9 font-mono text-xs"
          value={form.target}
          disabled={disabled}
          onChange={e => setForm(f => ({ ...f, target: e.target.value }))}
          placeholder="Exact PI tag name"
        />
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="grid gap-1.5">
          <Label htmlFor="ref-form-start" className="text-xs">
            Evaluation start
          </Label>
          <CalendarDateTimePicker
            id="ref-form-start"
            label="Evaluation start"
            value={form.start}
            onChange={start => setForm(f => ({ ...f, start }))}
            dataBounds={bounds}
            allowed={{ min: bounds.min, max: form.end || bounds.max }}
            defaultTime="00:00"
            resetTimeOnDayPick
            disabled={disabled}
            className="w-full"
          />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="ref-form-end" className="text-xs">
            Evaluation end
          </Label>
          <CalendarDateTimePicker
            id="ref-form-end"
            label="Evaluation end"
            value={form.end}
            onChange={end => setForm(f => ({ ...f, end }))}
            dataBounds={bounds}
            allowed={{ min: form.start || bounds.min, max: bounds.max }}
            defaultTime="23:59"
            resetTimeOnDayPick
            disabled={disabled}
            className="w-full"
          />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="ref-form-interval" className="text-xs">
            Interval
          </Label>
          <select
            id="ref-form-interval"
            className="h-9 rounded-md border border-input bg-transparent px-2 text-sm"
            value={form.interval}
            disabled={disabled}
            onChange={e => setForm(f => ({ ...f, interval: e.target.value }))}
          >
            {INTERVALS.map(i => (
              <option key={i} value={i}>
                {i}
              </option>
            ))}
          </select>
        </div>
      </div>

      <Button
        type="button"
        size="sm"
        variant="outline"
        disabled={!ready || disabled}
        onClick={() => imp.applyForm({ ...form, inputs })}
      >
        Use these values
      </Button>
    </div>
  )
}

/** MODEL-IMPORT-023. Which inputs take their drift range from the file's
 *  `ranges` and which from the readings the check reads. */
export function driftRangeText(
  inputs: readonly string[],
  ranges: Record<string, unknown> | undefined,
  readings: string,
): string {
  const ranged = inputs.filter(t => ranges && t in ranges).length
  const n = inputs.length
  if (ranged === 0) {
    return `From the readings in ${readings}. Add "ranges" to the file to use the model's own operating range instead.`
  }
  if (ranged === n) {
    return `From the file's ranges for all ${n} inputs: live values outside them count as input drift, whatever ${readings} holds.`
  }
  return `${ranged} of ${n} inputs from the file's ranges; the other ${n - ranged} from the readings in ${readings}.`
}
