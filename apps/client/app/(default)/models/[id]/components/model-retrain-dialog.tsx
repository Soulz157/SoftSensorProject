'use client'

import { useState } from 'react'
import { AlertTriangle, Sparkles, Wand2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Checkbox } from '@/components/ui/checkbox'
import type { RetrainCriterion } from '@/lib/acceptance-criteria'
import { RetrainCriteriaPicker } from './retrain-criteria'
import { CvFoldsField } from '@/app/(default)/models/create/components/pipeline/training-config/cv-folds-field'
import type { RetrainIncumbent } from '@/services/model-retrain'
import type { CandidateInput } from '@/services/model-draft'
import type { AIModel } from '@/types'
import { CustomFinetuneForm } from './custom-finetune-form'
import { AutoFinetunePlan } from './auto-finetune-plan'
import { FinetuneSection } from './finetune-parts'
import { RetrainMonitoringContext } from './retrain-monitoring-context'
import { cn } from '@/lib/utils'
import { splitPercentFrom } from '@/lib/retrain-finetune'
import type { HyperparamValue } from '@/store/model-pipeline'
import {
  RetrainBaseDataset,
  RetrainDataStrategy,
  retrainUsesNewData,
  type RetrainDataStrategy as RetrainDataStrategyValue,
} from './retrain-data-strategy'

// Same bounds as Step 3's Cross-Validation (3–10). The server accepts 2–10;
// the real ceiling is data-dependent and checked when the retrain starts.
const RETRAIN_CV_MIN = 3
const RETRAIN_CV_MAX = 10
const RETRAIN_CV_DEFAULT = 5

export interface StartRetrainOptions {
  /** MODEL-SERVE-019. Always sent now — a retrain always ingests new data.
   *  Was optional (server defaulted an absent value to 'KEEP_EXISTING'). */
  strategy: RetrainDataStrategyValue
  additionalDatasetVersionId?: string
  /** Both or neither — the server refuses a half-open window. ISO-8601. */
  newValidationFrom?: string
  newValidationTo?: string
  /** Custom Finetune's own train ratio (0.5–0.95). Omitted = the current
   *  version's ratio, reused server-side (Auto Finetune never sends one). */
  trainTestSplit?: number
  /** MODEL-SERVE-026-T05. Folds for the cross-validation of the gap; New
   *  data only. Omitted = none. */
  cvFolds?: number
  /** MODEL-SERVE-026-T06. Custom Finetune only; false skips the B refit. */
  refitCurrentSettings?: boolean
  /** MODEL-SERVE-026-T07. Criteria chosen before starting; New data only. */
  acceptanceCriteria?: RetrainCriterion[]
}

export function ModelRetrainDialog({
  open,
  onClose,
  model,
  incumbent,
  loading,
  isRetraining,
  error,
  resumed,
  onStart,
}: {
  open: boolean
  onClose: () => void
  model: AIModel
  /** Null while loading, or when the model has no PRODUCTION version —
   *  either way there is nothing to retrain against yet. */
  incumbent: RetrainIncumbent | null
  /** True while the incumbent is still being fetched. Distinct from
   *  `incumbent === null`, which is a FACT (no PRODUCTION version) — see
   *  the pre-flight note below. */
  loading: boolean
  isRetraining: boolean
  error: string | null
  /**
   * MODEL-SERVE-017. Present when the operator has just come back from the
   * Data Studio wizard, having built a dataset for this retrain — restores
   * the strategy they chose and preselects what they made. Null on a normal
   * open.
   */
  resumed?: {
    strategy: 'AUGMENT_DATA' | 'NEW_DATA_ONLY'
    datasetId: string | null
    versionId: string | null
  } | null
  onStart: (
    candidates?: CandidateInput[],
    options?: StartRetrainOptions,
  ) => void
}) {
  const [hyperparameters, setHyperparameters] = useState<Record<
    string,
    HyperparamValue
  > | null>(null)
  // Custom Finetune's train share, in percent. Null until the operator
  // touches it, so it follows the current version's own ratio — which
  // arrives after this dialog mounts — instead of freezing the default.
  const [trainSplitChoice, setTrainSplitChoice] = useState<number | null>(null)
  const trainSplit =
    trainSplitChoice ?? splitPercentFrom(incumbent?.trainTestSplit ?? null)
  // MODEL-SERVE-019. Defaults to 'AUGMENT_DATA' — 'KEEP_EXISTING' is no
  // longer offered (D01). Reset whenever the dialog (re)opens for a
  // different model — a strategy chosen for one model must never leak into
  // the next dialog open.
  const [dataStrategy, setDataStrategy] = useState<RetrainDataStrategyValue>(
    resumed?.strategy ?? 'AUGMENT_DATA',
  )
  // Null until the operator has filled in BOTH bounds; the strategy
  // component owns that rule so a half-typed range never reaches here.
  const [validationWindow, setValidationWindow] = useState<{
    from: string
    to: string
  } | null>(null)
  const [additionalDatasetVersionId, setAdditionalDatasetVersionId] = useState<
    string | null
  >(resumed?.versionId ?? null)
  // New data only + a version that ends before the current version's cut:
  // no validation window can exist in it, so Start can never enable.
  const [windowImpossible, setWindowImpossible] = useState(false)
  // MODEL-SERVE-026-T05. null = no cross-validation (the default).
  const [cvFolds, setCvFolds] = useState<number | null>(null)
  // MODEL-SERVE-026-T06. Default ON — the B refit is what lets the tab say
  // whether a change came from the data or from the settings.
  const [refitCurrentSettings, setRefitCurrentSettings] = useState(true)
  // MODEL-SERVE-026-T07. Which offered criteria the operator ticked. Both
  // unticked by default — nothing here recommends one.
  const [criteria, setCriteria] = useState<RetrainCriterion[]>([])

  // MODEL-SERVE-017. The dialog is remounted by the return navigation, so the
  // initial state above is normally enough. This re-seeds it for the case
  // where it is not — arriving while the component is already mounted —
  // keyed on the resumed values so it never fights the operator's own later
  // edits within one visit. Adjusted during render (React's "storing
  // information from previous renders" pattern), not in an effect.
  const resumedKey = resumed
    ? JSON.stringify([resumed.strategy, resumed.versionId ?? null])
    : null
  const [seededResumeKey, setSeededResumeKey] = useState<string | null>(null)
  if (seededResumeKey !== resumedKey) {
    setSeededResumeKey(resumedKey)
    if (resumed) {
      setDataStrategy(resumed.strategy)
      setAdditionalDatasetVersionId(resumed.versionId ?? null)
    }
  }

  // MODEL-SERVE-017/019. Forwards whichever new-data strategy was chosen
  // rather than a hardcoded AUGMENT_DATA, so NEW_DATA_ONLY cannot silently
  // submit as an augmentation and train on rows the operator asked to leave
  // out. `strategy` is now ALWAYS present (MODEL-SERVE-019 — the server no
  // longer defaults an absent value); `additionalDatasetVersionId` still
  // gates the whole object, since Start stays disabled without one anyway
  // (`augmentIncomplete` below) and there is nothing valid to submit yet.
  const startOptions: StartRetrainOptions | undefined =
    additionalDatasetVersionId
      ? {
          strategy: dataStrategy,
          additionalDatasetVersionId,
          // Spread so the keys are ABSENT rather than explicitly undefined
          // when no window was chosen — the trigger schema is .strict() and
          // both-or-neither.
          ...(validationWindow
            ? {
                newValidationFrom: validationWindow.from,
                newValidationTo: validationWindow.to,
              }
            : {}),
          // MODEL-SERVE-026-T05. Absent unless asked for, and only for New
          // data only — the server refuses it anywhere else.
          ...(dataStrategy === 'NEW_DATA_ONLY' && cvFolds !== null
            ? { cvFolds }
            : {}),
          // MODEL-SERVE-026-T07. Only New data only has the shared window
          // both versions are scored on — the one population a criterion
          // may read.
          ...(dataStrategy === 'NEW_DATA_ONLY' && criteria.length > 0
            ? { acceptanceCriteria: criteria }
            : {}),
        }
      : undefined

  // MODEL-SERVE-014-T08. A model with no PRODUCTION version 404s the trigger
  // — refused BEFORE the user submits, matching triggerRetrainService's own
  // precondition, rather than surfacing it only as a failed request.
  //
  // CORRECTED: this used to be a bare `incumbent === null`, which asserted
  // "no PRODUCTION version" for THREE different states — the real one, a
  // still-in-flight fetch, and any failed read (a 404 from a route the
  // running server had not registered, a 403, a dropped request). A model
  // with a promoted version was told to promote one, and the actual error
  // was hidden by this same banner's own `!noIncumbent` guard below. Only
  // a settled, error-free read is allowed to make that claim now.
  const noIncumbent = !loading && error === null && incumbent === null
  const disabled = isRetraining || loading || incumbent === null
  // AUGMENT_DATA chosen but no version picked yet — a retrain still trains
  // nothing without one. MODEL-SERVE-021-D02: NEW_DATA_ONLY also needs the
  // validation window — it replaces the training data outright and carves no
  // frozen slice any more, so that window is the ONLY way left to compare
  // the two versions, and the DTO refuses the trigger outright without one.
  const augmentIncomplete =
    retrainUsesNewData(dataStrategy) &&
    (!additionalDatasetVersionId ||
      (dataStrategy === 'NEW_DATA_ONLY' && !validationWindow))
  // Names the SPECIFIC missing piece rather than a generic sentence: for New
  // data only, dataset/version can both be chosen and Start is still
  // disabled on the window alone, which "choose a dataset and version" would
  // describe wrongly.
  const startBlockedReason = !additionalDatasetVersionId
    ? 'Choose a dataset and version above to start a retrain.'
    : dataStrategy === 'NEW_DATA_ONLY' && windowImpossible
      ? 'This version has no data after the current version’s test start — choose a later dataset to start a retrain.'
      : 'Set the validation window above to start a retrain.'

  return (
    <Dialog open={open} onOpenChange={o => !o && !isRetraining && onClose()}>
      {/* Two vertical grid rows — header, then body — at a DEFINITE height.
          `h-[90vh]`, not `max-h-`: Radix's scroll viewport is `height: 100%`,
          and a percentage against an indefinite height resolves to nothing,
          so the dialog grew with its content instead of scrolling. That is
          why expanding "Explore this data" or switching to Custom Finetune
          pushed the tail off-screen with no way to reach it.
          `minmax(0,1fr)` on the body row is the other half: a grid row's
          default `auto` minimum refuses to shrink below content, which would
          hand the scroll container an unbounded height again. */}
      <DialogContent className="grid h-[90vh] grid-rows-[auto_minmax(0,1fr)] gap-0 overflow-hidden p-0 sm:max-w-6xl">
        <DialogHeader className="border-b border-border p-6 pb-4">
          <DialogTitle>Retrain {model.name}</DialogTitle>
        </DialogHeader>

        <ScrollArea className="min-h-0">
          {/* Landscape: decisions on the left, read-only context on the
              right (base dataset + input drift). Stacks below `md`. The right
              column exists only once an incumbent does — with none, there is
              no base dataset or monitoring to show, and an empty 17rem track
              would just squeeze the left. */}
          {/* `min-h-0` on this grid and its columns, not just `min-w-0`: a
              grid item's default `min-height: auto` refuses to shrink below
              its content, which is the same trap the body row above solves
              with `minmax(0,1fr)`. */}
          <div
            className={cn(
              'grid min-h-0 gap-6 p-6',
              incumbent !== null && 'md:grid-cols-[minmax(0,1fr)_17rem]',
            )}
          >
            <div className="min-h-0 min-w-0 space-y-4">
              {loading && (
                <p className="text-xs text-muted-foreground">
                  Checking the current production version…
                </p>
              )}

              {noIncumbent && (
                <div className="flex items-center gap-2 rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2.5 text-xs font-medium text-amber-700 dark:text-amber-300">
                  <AlertTriangle
                    aria-hidden="true"
                    className="h-4 w-4 shrink-0"
                  />
                  This model has no PRODUCTION version yet — promote a version
                  before retraining. A retrain improves on what is live.
                </div>
              )}

              {error && (
                <div className="flex items-center gap-2 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2.5 text-xs font-medium text-destructive">
                  <AlertTriangle
                    aria-hidden="true"
                    className="h-4 w-4 shrink-0"
                  />
                  {error}
                </div>
              )}

              {incumbent !== null && (
                <RetrainDataStrategy
                  workspaceId={model.workspaceId}
                  modelId={model.id}
                  incumbent={incumbent}
                  strategy={dataStrategy}
                  onStrategyChange={setDataStrategy}
                  additionalDatasetVersionId={additionalDatasetVersionId}
                  onValidationWindowChange={setValidationWindow}
                  onWindowImpossibleChange={setWindowImpossible}
                  onAdditionalDatasetVersionChange={
                    setAdditionalDatasetVersionId
                  }
                  initialDatasetId={resumed?.datasetId ?? null}
                  disabled={disabled}
                />
              )}

              {/* MODEL-SERVE-026-T05. Cross-validation of the GAP: each
                  candidate also refits on k expanding folds and is scored
                  beside the current version per fold. Same control as Step 3
                  (`CvFoldsField`), shown under both strategies so the dialog
                  reads the same; New data only is the only one it can run
                  under — the server refuses cvFolds anywhere else. */}
              <CvFoldsField
                idPrefix="retrain-cv"
                nSplits={
                  dataStrategy === 'NEW_DATA_ONLY'
                    ? (cvFolds ?? undefined)
                    : undefined
                }
                onNSplitsChange={k => setCvFolds(k ?? null)}
                min={RETRAIN_CV_MIN}
                max={RETRAIN_CV_MAX}
                defaultK={RETRAIN_CV_DEFAULT}
                disabledReason={
                  dataStrategy !== 'NEW_DATA_ONLY'
                    ? 'Off for Existing + new data — it cannot give a fair comparison here.'
                    : disabled
                      ? 'Unavailable while the current version loads or a retrain is running.'
                      : null
                }
                description="Each candidate also trains on k time-ordered folds and is scored beside the current version per fold, so you can see whether the new version’s lead holds across time."
                disabledDetail={
                  dataStrategy !== 'NEW_DATA_ONLY' ? (
                    <details className="rounded-md bg-muted/60 px-2.5 py-2 text-[11px] text-muted-foreground">
                      <summary className="cursor-pointer font-medium text-foreground">
                        Why is this off for Existing + new data?
                      </summary>
                      <ol className="mt-1.5 list-decimal space-y-0.5 pl-4">
                        <li>
                          The current version was trained on the existing rows.
                        </li>
                        <li>
                          With Existing + new data, those same rows make up most
                          of every fold.
                        </li>
                        <li>
                          Scored on rows it already learned, the current
                          version’s error looks smaller than it really is.
                        </li>
                        <li>
                          The fold-by-fold gap would then compare a fair score
                          with an inflated one, so it could not tell you which
                          version is better.
                        </li>
                      </ol>
                      <p className="mt-1.5">
                        Choose New data only to cross-validate: neither version
                        has seen those rows.
                      </p>
                    </details>
                  ) : undefined
                }
                costNote={k =>
                  `Each candidate trains ${k} more times, so the retrain takes roughly ${k + 1}× as long. Refused before it starts if the new data has too few distinct target values (10 per fold) for ${k} folds.`
                }
              />

              {/* MODEL-SERVE-026-T07. Chosen BEFORE the retrain; the tab
                  states each verdict with both readings. Offered set comes
                  from the engine, never a list written here. */}
              {/* Shown under both strategies, like CV above; only New data
                  only has the shared window a criterion is judged on, so it
                  is disabled — not hidden — under Existing + new. */}
              <RetrainCriteriaPicker
                value={criteria}
                onChange={setCriteria}
                disabled={disabled || dataStrategy !== 'NEW_DATA_ONLY'}
                disabledReason={
                  dataStrategy !== 'NEW_DATA_ONLY'
                    ? 'Off for Existing + new data: a criterion is judged on the validation window both versions are scored on, and only New data only has one.'
                    : null
                }
              />

              <Tabs defaultValue="auto" className="flex w-full flex-col">
                <TabsList className="flex h-10 w-full flex-row items-center rounded-lg bg-muted p-1">
                  {/* Active tab in the primary blue (DESIGN_SYSTEM §7). The
                      label carries its own colour: the generated trigger's
                      dark text colour otherwise wins over an override. */}
                  <TabsTrigger
                    value="auto"
                    className="group/tab flex-1 cursor-pointer gap-1.5 data-[state=active]:bg-primary data-[state=active]:shadow-sm"
                  >
                    <span className="flex items-center gap-1.5 group-data-[state=active]/tab:text-primary-foreground">
                      <Sparkles className="h-3.5 w-3.5" aria-hidden />
                      Auto Finetune
                    </span>
                  </TabsTrigger>
                  <TabsTrigger
                    value="custom"
                    className="group/tab flex-1 cursor-pointer gap-1.5 data-[state=active]:bg-primary data-[state=active]:shadow-sm"
                  >
                    <span className="flex items-center gap-1.5 group-data-[state=active]/tab:text-primary-foreground">
                      <Wand2 className="h-3.5 w-3.5" aria-hidden />
                      Custom Finetune
                    </span>
                  </TabsTrigger>
                </TabsList>

                <TabsContent value="auto" className="space-y-4 pt-4">
                  <AutoFinetunePlan
                    modelId={model.id}
                    algorithm={incumbent?.algorithm ?? null}
                    incumbentHyperparameters={
                      incumbent?.hyperparameters ?? null
                    }
                    strategy={dataStrategy}
                    cvFolds={dataStrategy === 'NEW_DATA_ONLY' ? cvFolds : null}
                  />
                  <Button
                    className="w-full gap-2"
                    onClick={() => {
                      onStart(undefined, startOptions)
                      onClose()
                    }}
                    disabled={disabled || augmentIncomplete}
                  >
                    <Sparkles className="h-4 w-4" />
                    {isRetraining ? 'Retraining…' : 'Start Auto Finetune'}
                  </Button>
                  {/* MODEL-SERVE-019-T02. Explains WHY Start is disabled
                      instead of leaving a greyed-out button unexplained. */}
                  {augmentIncomplete && !disabled && (
                    <p className="text-xs text-muted-foreground">
                      {startBlockedReason}
                    </p>
                  )}
                </TabsContent>

                <TabsContent value="custom" className="space-y-4 pt-4">
                  <CustomFinetuneForm
                    algorithm={incumbent?.algorithm ?? null}
                    incumbentHyperparameters={
                      incumbent?.hyperparameters ?? null
                    }
                    hyperparameters={hyperparameters}
                    onChange={setHyperparameters}
                    trainSplit={trainSplit}
                    onTrainSplitChange={setTrainSplitChoice}
                    disabled={disabled}
                    modelId={model.id}
                  />
                  {/* MODEL-SERVE-026-T06. On by default, cost stated. */}
                  <FinetuneSection title="Comparison">
                    <div className="flex items-start gap-2">
                      <Checkbox
                        id="finetune-refit-current"
                        checked={refitCurrentSettings}
                        onCheckedChange={v =>
                          setRefitCurrentSettings(v === true)
                        }
                        disabled={disabled}
                        className="mt-0.5"
                      />
                      <label
                        htmlFor="finetune-refit-current"
                        className="cursor-pointer text-xs text-muted-foreground"
                      >
                        <span className="font-medium text-foreground">
                          Also refit the current version&apos;s own settings on
                          the new data
                        </span>{' '}
                        — one more fit, so the result can show what the data
                        changed and what your settings changed.
                      </label>
                    </div>
                  </FinetuneSection>
                  <Button
                    className="w-full gap-2"
                    onClick={() => {
                      if (!incumbent || !hyperparameters || !startOptions)
                        return
                      onStart(
                        [{ algorithm: incumbent.algorithm, hyperparameters }],
                        {
                          ...startOptions,
                          trainTestSplit: trainSplit / 100,
                          refitCurrentSettings,
                        },
                      )
                      onClose()
                    }}
                    disabled={disabled || augmentIncomplete || !hyperparameters}
                  >
                    <Wand2 className="h-4 w-4" />
                    {isRetraining ? 'Retraining…' : 'Start Custom Finetune'}
                  </Button>
                  {augmentIncomplete && !disabled && (
                    <p className="text-xs text-muted-foreground">
                      {startBlockedReason}
                    </p>
                  )}
                </TabsContent>
              </Tabs>
            </div>

            {incumbent !== null && (
              <aside className="min-h-0 min-w-0 space-y-4">
                <RetrainBaseDataset incumbent={incumbent} />
                <RetrainMonitoringContext model={model} />
              </aside>
            )}
          </div>
        </ScrollArea>
      </DialogContent>
    </Dialog>
  )
}
