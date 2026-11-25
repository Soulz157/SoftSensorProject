'use client'

import { useRef, useState } from 'react'
import {
  CalendarRange,
  Database,
  Download,
  FileUp,
  Loader2,
  RotateCw,
  Tags,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { CalendarDateTimePicker } from '@/components/calendar-date-time-picker'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { SourceCard } from '@/app/(default)/data-studio/create/components/data-source-picker'
import { useDataSources } from '@/hooks/use-data-sources'
import { useImportTagSearch } from '@/hooks/model/use-import-tag-search'
import { useImportInspection } from '@/hooks/model/use-import-inspection'
import { ImportInputsSection } from './import-inputs-section'
import { ImportPresetPicker } from './import-preset-picker'
import type { UseModelImportResult } from '@/hooks/model/use-model-import'
import {
  formatBytes,
  inputKnowledge,
  pickableWindow,
  toggleTag,
} from '@/lib/model-import-setup'
import { MODEL_FILE_EXTENSIONS } from '@/services/model-import'
import { cn } from '@/lib/utils'

interface Props {
  imp: UseModelImportResult
  /** For the workspace's feature presets. */
  workspaceId: string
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

const CARD = 'space-y-3 rounded-xl bg-card p-4 ring-1 ring-foreground/10'

/** The pressed/unpressed small toggle the Data Studio fetch settings use. */
function RoleToggle({
  pressed,
  disabled,
  onClick,
  children,
}: {
  pressed: boolean
  disabled?: boolean
  onClick: () => void
  children: React.ReactNode
}) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      disabled={disabled}
      onClick={onClick}
      className={cn(
        'h-7 rounded-md px-2.5 text-xs font-medium transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-40',
        pressed
          ? 'bg-primary text-primary-foreground'
          : 'bg-transparent text-foreground ring-1 ring-border hover:bg-muted',
      )}
    >
      {children}
    </button>
  )
}

/**
 * MODEL-IMPORT-005. Step 1 of the "Upload a model" path, in place of the dataset
 * picker: the model file, then where its inputs come from and over which period.
 *
 * Laid out like the Data Studio fetch step (source cards, then the tags, then
 * the time range with Fetch Data under it), so the same job looks the same in
 * both places. Only PI sources are listed — the ones the tag search can browse.
 * The file is stored as bytes and is not opened until the check in Step 3.
 */
export function ImportSourcePanel({ imp, workspaceId }: Props) {
  const { setup, file, busy, error, problem, datasetReady } = imp
  const { sources, loading: sourcesLoading } = useDataSources()
  const piSources = sources.filter(s => s.type === 'aveva')
  const [query, setQuery] = useState('')
  const search = useImportTagSearch(setup.sourceId, query)
  const fileInput = useRef<HTMLInputElement>(null)
  // Fixed when the panel opens, so the pickable span does not shift under a
  // user who is mid-selection.
  const [pickable] = useState(() => pickableWindow(new Date()))

  const isInput = (tag: string) => setup.featureTags.includes(tag)
  const fetching = busy === 'dataset'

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
            <p className="min-w-0 flex-1 truncate text-sm text-foreground">
              {file.fileName}
              <span className="ml-2 font-mono text-xs text-muted-foreground">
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
          hint="Where the model's input tags are read from"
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
                  // A different source has different tags: start them over.
                  imp.updateSetup({
                    sourceId: s.id,
                    featureTags: [],
                    targetTag: '',
                  })
                }}
              />
            ))}
          </div>
        )}
      </div>

      {setup.sourceId && (
        <>
          {/* ── Tags ───────────────────────────────────────────────────── */}
          <div className={CARD}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <CardHeading
                icon={Tags}
                title="Tags"
                hint="Mark each model input, and the lab tag it predicts"
              />
              <ImportPresetPicker workspaceId={workspaceId} imp={imp} />
            </div>
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              <div className="grid gap-1.5">
                <Label htmlFor="import-tag-search" className="text-xs">
                  Find tags
                </Label>
                <Input
                  id="import-tag-search"
                  type="search"
                  className="h-9 text-sm"
                  value={query}
                  onChange={e => setQuery(e.target.value)}
                  placeholder="Part of a tag name…"
                />
                <div
                  className="max-h-72 overflow-auto rounded-lg ring-1 ring-foreground/10"
                  role="group"
                  aria-label="Matching tags"
                >
                  {search.loading ? (
                    <p className="px-3 py-3 text-xs text-muted-foreground">
                      Searching…
                    </p>
                  ) : search.error ? (
                    <p className="px-3 py-3 text-xs text-destructive">
                      {search.error}
                    </p>
                  ) : search.tags.length === 0 ? (
                    <p className="px-3 py-3 text-xs text-muted-foreground">
                      No tags match.
                    </p>
                  ) : (
                    <ul className="divide-y divide-border/50">
                      {search.tags.map(tag => {
                        const name = tag.tag_name
                        const lab = setup.targetTag === name
                        const input = isInput(name)
                        return (
                          <li
                            key={name}
                            className={cn(
                              'flex items-center gap-2 px-3 py-2 transition-colors hover:bg-muted/20',
                              (input || lab) && 'bg-primary/5',
                            )}
                          >
                            <span className="min-w-0 flex-1">
                              <span
                                className="block truncate font-mono text-xs text-foreground"
                                title={name}
                              >
                                {name}
                              </span>
                              {(tag.description || tag.unit) && (
                                <span className="block truncate text-[11px] text-muted-foreground">
                                  {[tag.description, tag.unit]
                                    .filter(Boolean)
                                    .join(' · ')}
                                </span>
                              )}
                            </span>
                            <RoleToggle
                              pressed={input}
                              disabled={lab}
                              onClick={() =>
                                imp.updateSetup({
                                  featureTags: toggleTag(
                                    setup.featureTags,
                                    name,
                                  ),
                                })
                              }
                            >
                              Input
                            </RoleToggle>
                            <RoleToggle
                              pressed={lab}
                              disabled={input}
                              onClick={() =>
                                imp.updateSetup({ targetTag: lab ? '' : name })
                              }
                            >
                              Lab
                            </RoleToggle>
                          </li>
                        )
                      })}
                    </ul>
                  )}
                </div>
                {search.hasMore && (
                  <p className="text-[11px] text-muted-foreground">
                    More tags match than are shown. Type more of the name to
                    narrow the list.
                  </p>
                )}
              </div>

              <ImportInputsSection
                imp={imp}
                knowledge={knowledge}
                inspecting={inspection.inspecting}
                inspectionError={inspectionError}
              />
            </div>
          </div>

          {/* ── Time range + Fetch Data ────────────────────────────────── */}
          <div className={CARD}>
            <CardHeading
              icon={CalendarRange}
              title="Time range"
              hint="The readings the model is scored on"
            />
            <div className="grid grid-cols-2 gap-3">
              <div className="grid gap-1.5">
                <Label htmlFor="import-start" className="text-xs">
                  Start
                </Label>
                <CalendarDateTimePicker
                  id="import-start"
                  label="Fetch window start"
                  value={setup.start}
                  onChange={start => imp.updateSetup({ start })}
                  dataBounds={pickable}
                  allowed={{
                    min: pickable.min,
                    max: setup.end || pickable.max,
                  }}
                  defaultTime="00:00"
                  resetTimeOnDayPick
                  disabled={fetching}
                  className="w-full"
                />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="import-end" className="text-xs">
                  End
                </Label>
                <CalendarDateTimePicker
                  id="import-end"
                  label="Fetch window end"
                  value={setup.end}
                  onChange={end => imp.updateSetup({ end })}
                  dataBounds={pickable}
                  allowed={{
                    min: setup.start || pickable.min,
                    max: pickable.max,
                  }}
                  defaultTime="23:59"
                  resetTimeOnDayPick
                  disabled={fetching}
                  className="w-full"
                />
              </div>
            </div>
            <p className="text-[11px] text-muted-foreground">
              Readings for the tags above are fetched raw, with no cleaning or
              scaling. Only rows that have a lab value are scored, so pick a
              period that covers your lab results.
            </p>

            <Button
              className="w-full"
              variant={datasetReady ? 'outline' : 'default'}
              disabled={problem !== null || busy !== null}
              onClick={() => void imp.prepareDataset()}
            >
              {fetching ? (
                <>
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  Fetching…
                </>
              ) : (
                <>
                  {datasetReady ? (
                    <RotateCw className="mr-2 h-4 w-4" />
                  ) : (
                    <Download className="mr-2 h-4 w-4" />
                  )}
                  {datasetReady ? 'Re-fetch' : 'Fetch Data'}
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
                Data fetched. Continue to review it.
              </p>
            ) : problem ? (
              <p className="text-[11px] text-muted-foreground">{problem}</p>
            ) : null}
          </div>
        </>
      )}

      {/* Before a source is picked the time-range card is not shown, so an
          upload error has to surface here. */}
      {!setup.sourceId && error && (
        <p role="alert" className="text-[11px] text-destructive">
          {error}
        </p>
      )}
    </div>
  )
}
