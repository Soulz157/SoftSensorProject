'use client'

import { useMemo, useState } from 'react'
import {
  Database,
  FlaskConical,
  GitCompare,
  Layers,
  PencilLine,
} from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { brandBoundedSample } from '@/lib/preprocessing'
import { DataAnalysisCard } from '@/app/(default)/data-studio/create/components/processing/data-analysis-card'
import { Button } from '@/components/ui/button'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import type { UsePipelineNavResult } from '@/hooks/model/use-model-pipeline-nav'
import { useDatasetEditHandoff } from '@/hooks/model/use-dataset-edit-handoff'
import { useDataSources } from '@/hooks/use-data-sources'
import { useWorkspaces } from '@/hooks/workspace/use-workspaces'
import { useArtifactMetadata } from '@/hooks/dataset/artifact/use-dataset-artifact-metadata'
import { useArtifactColumnStats } from '@/hooks/dataset/artifact/use-dataset-artifact-column-stats'
import { useArtifactRows } from '@/hooks/dataset/artifact/use-artifact-rows'
import { useArtifactHoldout } from '@/hooks/dataset/artifact/use-artifact-holdout'
import { useArtifactValidationRows } from '@/hooks/dataset/artifact/use-artifact-validation-rows'
import { useArtifactFeatureSpec } from '@/hooks/dataset/artifact/use-artifact-feature-spec'
import { inverseScale } from '@/lib/inverse-scale'
import { PREVIEW_MAX_ROWS } from '@/lib/downsample'
import type { EdaWindowControl, TimeWindow } from '@/lib/time-window'
import type { Dataset } from '@/lib/preprocessing'
import { perTagStatsOrdered } from '@/lib/dataset-stats'
import {
  SourceIdentityPanel,
  SourceStatsTiles,
} from './dataset-review/source-identity-panel'
import { SplitOverview } from './dataset-review/split-overview'
import { ReviewSectionHeading } from './dataset-review/review-section-heading'
import { PerTagStatsPanel } from './dataset-review/per-tag-stats-panel'
import { HoldoutPanel } from './dataset-review/holdout-panel'
import { LabStaleNotice } from '@/app/(default)/data-studio/create/components/lab-stale-notice'
import { DatasetCompareModal } from '@/app/(default)/data-studio/components/dataset-compare-modal'

interface Props {
  nav: UsePipelineNavResult
}

/**
 * Step 2 — Dataset Review (MODEL-FLOW-010). Reads the dataset selected at
 * Step 1's committed artifact and shows WHAT the user is about to train on
 * before Step 3 configures HOW. Holds no server state of its own: no atom
 * beyond `mpSelectedDatasetAtom` (already set by Step 1) is read, and
 * nothing here PATCHes the ModelDraft.
 *
 * Composition, not a new capability — the same set `DatasetDetailSheet`
 * already proves (`useArtifactMetadata`/`useArtifactColumnStats`/
 * `useArtifactRows`/`useArtifactCorrelation`), plus the new
 * `useArtifactHoldout` (MODEL-FLOW-010-T06).
 *
 * REVERSED 2026-08-21 (user request): this step now DOES mount
 * `DataAnalysisCard`. The earlier finding — that the card is welded to the
 * data-studio draft store — was accurate and is not being waved away; the
 * card was made store-agnostic instead. Passing `datasetId`/`artifactId`
 * routes every server-backed tab through the dataset-scoped artifact routes
 * with no `dw*` atom involved, and `showTransforms={false}` keeps its scaler
 * dialog (a WRITE to `dwScalerConfigsAtom`) out of a step whose contract is
 * that it configures nothing. Nothing is shared with the data-studio store any
 * more: supplying both ids also puts the card's tag selection in local state
 * (`useDatasetTagSelection({ isolated: true })`). It previously read
 * `dwHiddenTagsAtom`/`dwFocusedTagAtom` — visibility, not data, but a
 * data-studio session that had hidden tags left this step's Line tab stuck on
 * "Select one or more PI tags to plot", with no sidebar here to undo it.
 */
export function Phase2DatasetReview({ nav }: Props) {
  const dataset = nav.selectedDataset

  const { sources: allSources, loading: sourcesLoading } = useDataSources()
  const { workspaces } = useWorkspaces()

  // The hand-off writes the draft before navigating and aborts on failure —
  // see the hook. This step itself still PATCHes nothing: no mount effect and
  // no control here touches the draft.
  const { leaving, handOff } = useDatasetEditHandoff()
  const [editDialogOpen, setEditDialogOpen] = useState(false)
  // Training and Validation as switchable tabs (2026-10-18), both kept
  // mounted so switching never resets the analysis card's tag or period.
  const [reviewTab, setReviewTab] = useState<'training' | 'validation'>(
    'training',
  )
  const [compareOpen, setCompareOpen] = useState(false)

  const datasetId = dataset?.id ?? null
  const artifactId = dataset?.currentArtifactId ?? null
  const tags = useMemo(() => dataset?.tags ?? [], [dataset?.tags])
  const hasArtifact = artifactId !== null

  const {
    metadata,
    loading: metadataLoading,
    error: metadataError,
  } = useArtifactMetadata(datasetId, artifactId)

  const {
    columnStats,
    loading: statsLoading,
    missing: statsMissing,
    error: statsError,
  } = useArtifactColumnStats(datasetId, artifactId)

  // Still fetched here, not inside the card: the card's `dataset` prop is the
  // bounded frame its Line/Raw Table tabs render, and this is the step's own
  // bounded read. Bounded on BOTH axes (MODEL-FLOW-010-V03): at most 50 tags,
  // and rows sized to that width by `previewRowLimit` — up to 10,000 for a
  // narrow selection, fewer for a wide one — inside the chosen period.
  // Correlation is no longer fetched here at all; the card asks the server
  // itself.
  //
  // The period lives in local state, not a `dw*` atom: this step configures
  // nothing and reads no data-studio store (see the contract test).
  const [period, setPeriod] = useState<TimeWindow | null>(null)
  const {
    sample,
    totalRowCount,
    loading: sampleLoading,
  } = useArtifactRows(datasetId, artifactId, tags, {
    maxRows: PREVIEW_MAX_ROWS,
    timeWindow: period,
  })
  const edaWindow = useMemo<EdaWindowControl>(
    () => ({
      value: period,
      onChange: setPeriod,
      loading: sampleLoading,
      totalRows: totalRowCount,
      loadedRows: sample?.rows.length ?? 0,
    }),
    [period, sampleLoading, totalRowCount, sample],
  )

  // DS-LAKE-025-T06. `artifactId` here is the saved dataset's FINAL — the
  // post-`to_model_ready` frame, scaled to [0,1] by default with no UI
  // affordance to have declined. The card's OWN "show scaled preview" toggle
  // (`showScaled` in data-analysis-card.tsx) is inert with `showTransforms=
  // {false}` (`activeScalers` forced to `NO_SCALERS`, so `scaledTagCount` is
  // always 0) — it can only preview a FORWARD scale on top of whatever
  // `dataset` already is, never undo one already baked into the bytes. So
  // this is the one place that can fix it: same `scalingParams` inversion
  // `dataset-detail-sheet.tsx`'s Data preview and the Compare modal's train
  // side already apply, using the same `useArtifactFeatureSpec`.
  const { featureSpec } = useArtifactFeatureSpec(datasetId, artifactId)
  const scalingParams = featureSpec?.scalingParams ?? null

  const engineeringUnitSample = useMemo<Dataset | null>(() => {
    if (!sample) return null
    if (!scalingParams) return sample
    return {
      tags: sample.tags,
      rows: sample.rows.map(row => {
        const cells = { ...row.cells }
        for (const tag of sample.tags) {
          const cell = cells[tag]
          if (!cell) continue
          const inverted = inverseScale(cell.value, scalingParams[tag])
          // Left as-is (still scaled) when it cannot be inverted — never a
          // guessed value, same discipline the other two surfaces use.
          if (inverted !== null) cells[tag] = { ...cell, value: inverted }
        }
        return { ...row, cells }
      }),
    }
  }, [sample, scalingParams])

  // `BoundedSample` is a branded type and the brand is the whole point: it
  // certifies the frame came from a bounded server page. `useArtifactRows`
  // is exactly that, so branding here states a fact rather than dodging the
  // gate — an unbounded frame still cannot reach the card.
  const boundedSample = useMemo(
    () => brandBoundedSample(engineeringUnitSample ?? { tags: [], rows: [] }),
    [engineeringUnitSample],
  )

  const {
    holdout,
    loading: holdoutLoading,
    missing: holdoutMissing,
    error: holdoutError,
  } = useArtifactHoldout(datasetId, artifactId)

  // Same wording as the dataset detail sheet's own Compare button.
  const compareBlockedReason = holdoutLoading
    ? 'Loading validation data…'
    : holdoutMissing
      ? 'The validation data was split, but is no longer retained.'
      : holdoutError
        ? `Could not load the validation data — ${holdoutError}`
        : holdout === null
          ? 'No validation data was split from this dataset.'
          : null

  // The validation rows behind the Validation Data chart. Tags are passed only
  // once a holdout is known to exist — the hook does nothing on an empty list,
  // so a dataset with no holdout never issues the request. Unscaled, like the
  // train preview above (already inverted), so no inversion here.
  const validationRows = useArtifactValidationRows(
    datasetId,
    artifactId,
    holdout ? tags : [],
    { maxRows: PREVIEW_MAX_ROWS },
  )

  // The training artifact's own row count — holdout rows were cut out of it
  // when the dataset was built, so this never includes validation rows.
  const trainRows = metadata?.rowCount ?? dataset?.rowCount ?? 0

  const workspaceName = dataset
    ? (workspaces.find(w => w.id === dataset.workspaceId)?.name ??
      'Unknown Workspace')
    : ''

  const sources = useMemo(() => {
    if (!dataset) return []
    return dataset.sourceIds.map(id => {
      const s = allSources.find(src => src.id === id)
      return { name: s?.name ?? 'Unknown source', type: s?.type ?? null }
    })
  }, [dataset, allSources])

  // DS-LAKE-028-T06. Same inversion the data preview on this step already
  // applies, for the same reason: the column_stats sidecar is computed on the
  // post-to_model_ready frame, so its per-tag numbers are in [0,1] until
  // converted. Leaving the table scaled while the preview beside it was not
  // would have been the worse of the two states.
  const perTagStats = useMemo(
    () => perTagStatsOrdered(tags, columnStats?.stats, scalingParams),
    [columnStats, tags, scalingParams],
  )

  async function confirmEditDataset() {
    if (!dataset) return
    // Stays open when the draft could not be saved, so the error the hook
    // raises is read next to the action that caused it.
    if (await handOff(dataset, allSources)) setEditDialogOpen(false)
  }

  if (!dataset) {
    return (
      <div className="flex flex-col items-center gap-2 rounded-xl bg-muted/30 py-8 text-center ring-1 ring-foreground/10">
        <Layers className="h-7 w-7 text-muted-foreground/30" />
        <p className="text-xs text-muted-foreground">
          No dataset selected — go back to Step 1.
        </p>
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">
          What this model will train on. Nothing here is configured — that is
          the next step.
        </p>
        <Button
          variant="outline"
          size="sm"
          className="shrink-0 gap-1.5"
          onClick={() => setEditDialogOpen(true)}
        >
          <PencilLine className="h-3.5 w-3.5" />
          Edit dataset
        </Button>
      </div>

      <SourceIdentityPanel
        dataset={dataset}
        workspaceName={workspaceName}
        sources={sources}
        sourcesLoading={sourcesLoading}
        metadata={metadata}
        metadataLoading={metadataLoading}
        metadataError={metadataError}
        showStats={!hasArtifact}
      />

      {hasArtifact ? (
        <>
          {/* Layout C (user pick, 2026-10-14): the split first, then one
              section per side, so nothing about the validation rows sits in
              the middle of the training data's own summary and analysis.
              Since 2026-10-18 the two sections are tabs, unchanged inside. */}
          <SplitOverview
            dataStart={metadata?.startTime ?? null}
            dataEnd={metadata?.endTime ?? null}
            trainRows={trainRows}
            holdout={holdout}
            loading={metadataLoading || holdoutLoading}
          />

          <Tabs
            value={reviewTab}
            onValueChange={v =>
              setReviewTab(v === 'validation' ? 'validation' : 'training')
            }
            className="grid grid-cols-1 w-full gap-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border space-y-2">
              <TabsList className="inline-flex flex-wrap gap-4">
                <TabsTrigger value="training" className="cursor-pointer gap-2">
                  <Database className="h-3.5 w-3.5" /> Training data
                </TabsTrigger>
                <TabsTrigger
                  value="validation"
                  className="cursor-pointer gap-2"
                >
                  <FlaskConical className="h-3.5 w-3.5" /> Validation data
                </TabsTrigger>
              </TabsList>
              <Button
                variant="outline"
                size="sm"
                className="mb-1.5 shrink-0 gap-1.5"
                disabled={compareBlockedReason !== null}
                title={
                  compareBlockedReason ??
                  'Compare the training or raw data against the validation data'
                }
                onClick={() => setCompareOpen(true)}
              >
                <GitCompare className="h-3.5 w-3.5" />
                Compare Dataset
              </Button>
            </div>

            <TabsContent
              value="training"
              forceMount
              className="data-[state=inactive]:hidden"
            >
              <section
                aria-labelledby="training-data-title"
                className="space-y-3"
              >
                <ReviewSectionHeading
                  id="training-data-title"
                  icon={<Database className="h-4 w-4 text-primary" />}
                  title="Training data"
                  description="Rows the model learns from. Step 3 splits them into train and test."
                  badge={
                    <Badge
                      variant="secondary"
                      className="font-mono text-[11px] tabular-nums"
                    >
                      {trainRows.toLocaleString()} rows
                    </Badge>
                  }
                />
                <SourceStatsTiles
                  dataset={dataset}
                  metadata={metadata}
                  metadataLoading={metadataLoading}
                  metadataError={metadataError}
                />
                <section className="space-y-2">
                  <p className="text-sm font-semibold text-foreground">
                    Per-tag statistics
                  </p>
                  <PerTagStatsPanel
                    stats={perTagStats}
                    loading={statsLoading}
                    missing={statsMissing}
                    error={statsError}
                  />
                </section>

                {/* Same rule as Data Studio Step 2, over this step's own bounded
              read — the scope note says so rather than implying the whole
              artifact was scanned. */}
                <LabStaleNotice
                  dataset={engineeringUnitSample ?? { tags: [], rows: [] }}
                  scopeNote={
                    totalRowCount !== null &&
                    (engineeringUnitSample?.rows.length ?? 0) < totalRowCount
                      ? `Checked the ${(engineeringUnitSample?.rows.length ?? 0).toLocaleString()} loaded rows of ${totalRowCount.toLocaleString()}.`
                      : undefined
                  }
                />

                {/* Replaces the old PreviewCorrelationPanel outright rather than
              sitting beside it — the card's Raw Table tab IS that bounded
              preview and its Correlation tab IS those ranked pairs, so
              keeping both would render the same two things twice on one
              screen. The panel file is left in place, so restoring it is a
              one-line change if the tabs turn out to be too much here.

              `range` only picks the trend chart's x-axis tick format; this
              step has no range concept of its own (the artifact's real span
              is shown by SourceIdentityPanel above), so it takes the neutral
              middle option rather than implying a window that was chosen. */}
                <DataAnalysisCard
                  dataset={boundedSample}
                  range="7d"
                  datasetId={datasetId}
                  artifactId={artifactId}
                  showTransforms={false}
                  showTagSelector
                  edaWindow={edaWindow}
                />
              </section>
            </TabsContent>

            <TabsContent
              value="validation"
              forceMount
              className="data-[state=inactive]:hidden"
            >
              <section
                aria-labelledby="validation-data-title"
                className="space-y-3"
              >
                <ReviewSectionHeading
                  id="validation-data-title"
                  icon={<FlaskConical className="h-4 w-4 text-chart-5" />}
                  title="Validation data"
                  description="Held out when the dataset was built. The model never trains on these rows; Model Selection and Evaluation score it on them."
                  badge={
                    holdout ? (
                      <Badge className="bg-chart-5/15 font-mono text-[11px] text-chart-5 tabular-nums">
                        {holdout.rowCount.toLocaleString()} rows · held out
                      </Badge>
                    ) : null
                  }
                />
                <HoldoutPanel
                  holdout={holdout}
                  loading={holdoutLoading}
                  error={holdoutError}
                  rows={validationRows}
                />
              </section>
            </TabsContent>
          </Tabs>

          <DatasetCompareModal
            open={compareOpen}
            onOpenChange={setCompareOpen}
            datasetId={datasetId}
            artifactId={artifactId}
            availableTags={tags}
            holdout={holdout}
            rawArtifactId={dataset.adoptedBronzeArtifactId ?? null}
          />
        </>
      ) : (
        // One shared message for the whole lower half rather than four
        // independent empty states — a dataset with no committed artifact
        // yet has nothing real to show in any of them, for the same reason.
        <div className="rounded-lg border border-border p-6 text-center text-xs text-muted-foreground">
          This dataset has no stored artifact yet — statistics, correlations,
          the validation holdout, and a data preview will appear once its rows
          are committed.
        </div>
      )}

      {/* Warn-and-navigate, not an overlay and not a URL-addressable resume:
          the dataset wizard is a route, so leaving is a real navigation and
          the dialog says exactly what survives it. The copy may promise a
          resume only because Step 1's Drafts in progress can honour one
          (T08) — and it names that location, so keep the two in step. */}
      <AlertDialog open={editDialogOpen} onOpenChange={setEditDialogOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Edit “{dataset.name}”?</AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="space-y-2 text-sm text-muted-foreground">
                <p>
                  You will leave this wizard and open the dataset in Data
                  Studio.
                </p>
                <p>
                  Your model draft is saved first. Pick it up again from{' '}
                  <span className="font-medium text-foreground">
                    New Model → Step 1 → Drafts in progress
                  </span>{' '}
                  — the browser Back button will not restore it.
                </p>
                <p>
                  If the edit removes the tag you selected as the target, you
                  will be asked to choose a new one when you return.
                </p>
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={leaving}>Stay here</AlertDialogCancel>
            <AlertDialogAction
              disabled={leaving}
              onClick={event => {
                // The dialog closes on click by default; leaving must wait
                // for the PATCH so a failure can keep the user here.
                event.preventDefault()
                void confirmEditDataset()
              }}
            >
              {leaving ? 'Saving draft…' : 'Save draft & edit dataset'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
