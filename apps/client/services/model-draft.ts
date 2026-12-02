import { fetchClient } from '@/lib/fetcher'
import type { AIModel } from '@/types'
import type { DeploymentConfig } from '@/lib/model-config'
import type { HoldoutAbsence, SourcedMetrics } from '@/lib/metric-source'
import type { ModelVersionNumber } from '@/lib/model-version-number'

/**
 * `ModelDraft` — the Model Creation wizard's server-side owner while no
 * `Model` row exists yet (MODEL-FLOW-002, see decisions.draft_persistence).
 *
 * Deliberately mirrors `services/dataset-draft.ts`'s shape closely, with one
 * intentional divergence: `patch` exists here and does not there. A training
 * container has no browser and reads its spec from this row over HTTP, so
 * the row must be kept current as Step 2's config changes — the dataset
 * wizard ships its recipe once, at Save; this one cannot.
 */

interface ApiResponse<T> {
  data: T
  statusCode: number
  message: string
  type: string
}

export type ModelDraftStatus = 'ACTIVE' | 'TRAINED' | 'SAVED' | 'ABANDONED'

export interface ModelDraft {
  id: string
  name: string | null
  workspaceId: string
  plantId: string | null
  nodeId: string | null
  datasetId: string | null
  targetY: string | null
  algorithm: string | null
  hyperparameters: unknown
  splitRatio: number | null
  status: ModelDraftStatus
  currentRunId: string | null
  /** MODEL-FLOW-013-T08. `selectedRunId ?? bestRunId` from the draft's most
   *  recent terminal candidate job, else `currentRunId` — the one field
   *  Evaluation/Save-Model-adoption should read, never `currentRunId`
   *  directly, so a user's selection can override what they see. */
  resolvedRunId: string | null
  /** MODEL-FLOW-018-T02. The user's own explicit standalone choice (a run no
   *  ModelCandidateJob owns) — null until Select is used, and null again
   *  once a newer launch or a job-level selection supersedes it. Distinct
   *  from `resolvedRunId`, which is non-null for ANY draft with any run at
   *  all: this is the one field that says whether the user actually chose
   *  something, which is what a "Carrying forward: …" footer needs to know
   *  before it renders. */
  selectedRunId: string | null
  savedModelId: string | null
  /** MODEL-IMPORT-006-T04. Set when this draft is a new version of an existing
   *  uploaded model; Save then adds the next version to it. */
  targetModelId?: string | null
  createdAt: string
  updatedAt: string
}

export interface CreateModelDraftInput {
  workspaceId: string
  name?: string
  plantId?: string
  nodeId?: string
  datasetId?: string
  /** MODEL-IMPORT-006-T04. Draft a new version of this uploaded model. */
  targetModelId?: string
}

/**
 * All-optional — the client PATCHes whichever fields changed, debounced.
 * splitRatio is a FRACTION (0.5-0.95), never a percentage — convert at the
 * call site, same boundary rule MODEL-FLOW-003-T10 states for the API.
 */
export interface PatchModelDraftInput {
  name?: string
  plantId?: string | null
  nodeId?: string | null
  datasetId?: string | null
  targetY?: string | null
  algorithm?: string | null
  hyperparameters?: Record<string, unknown>
  splitRatio?: number | null
}

/**
 * Filters for the draft list (MODEL-FLOW-010-T08). Both optional and neither
 * widens access — the server scopes to the caller's workspaces regardless.
 */
export interface ListModelDraftsQuery {
  workspaceId?: string
  status?: ModelDraftStatus
}

const base = '/api/v1/authorized/model-drafts'
const one = (draftId: string) => `${base}/${encodeURIComponent(draftId)}`

export const modelDraftService = {
  create: (body: CreateModelDraftInput): Promise<ApiResponse<ModelDraft>> =>
    fetchClient(base, { method: 'POST', body: JSON.stringify(body) }),

  list: (
    query: ListModelDraftsQuery = {},
  ): Promise<ApiResponse<ModelDraft[]>> => {
    const params = new URLSearchParams()
    if (query.workspaceId) params.set('workspaceId', query.workspaceId)
    if (query.status) params.set('status', query.status)
    const qs = params.toString()
    return fetchClient(qs ? `${base}?${qs}` : base, { method: 'GET' })
  },

  get: (draftId: string): Promise<ApiResponse<ModelDraft>> =>
    fetchClient(one(draftId), { method: 'GET' }),

  patch: (
    draftId: string,
    body: PatchModelDraftInput,
  ): Promise<ApiResponse<ModelDraft>> =>
    fetchClient(one(draftId), { method: 'PATCH', body: JSON.stringify(body) }),

  abandon: (draftId: string): Promise<ApiResponse<ModelDraft>> =>
    fetchClient(`${one(draftId)}/abandon`, { method: 'POST' }),

  /**
   * MODEL-FLOW-007. The ONLY persistence boundary — creates the Model,
   * adopting the draft's winning run by pointer. What a user can still
   * choose at Save time; algorithm/hyperparameters/target/split are derived
   * server-side from that run, not sent here. 409s if the draft is already
   * SAVED, 422s if it has no SUCCEEDED run yet.
   *
   * MODEL-SERVE-001-T08. `modelVersion` is the version this SAME
   * transaction minted (always version 1 — a brand-new Model can hold no
   * other) — the number Save & Deploy must promote, never a literal.
   */
  save: (
    draftId: string,
    body: {
      name: string
      nodeId?: string
      description?: string
      deployment?: DeploymentConfig
    },
  ): Promise<
    ApiResponse<
      AIModel & { modelVersion: { id: string; version: ModelVersionNumber } }
    >
  > =>
    fetchClient(`${one(draftId)}/save`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  /** MODEL-FLOW-018-T02. Records which STANDALONE run (one no
   *  ModelCandidateJob owns) carries forward. Refused server-side (400) for
   *  a run not of this draft, one still QUEUED/RUNNING, one that FAILED/
   *  CANCELED, or one whose own candidate job is still QUEUED/RUNNING. */
  selectRun: (
    draftId: string,
    runId: string,
  ): Promise<ApiResponse<ModelDraft>> =>
    fetchClient(`${one(draftId)}/select-run`, {
      method: 'POST',
      body: JSON.stringify({ runId }),
    }),
}

/**
 * Draft-scoped training runs (MODEL-FLOW-003) — `authorized/model-drafts/
 * :draftId/runs*`, mounted by `ModelDraftRunAuthorizedController` alongside
 * the draft CRUD this file already wraps. Kept in this file rather than a
 * new one: same base path, same auth shape, and a run cannot outlive the
 * draft that owns it until Save Model adopts it.
 */

export type ModelRunStatus =
  | 'QUEUED'
  | 'RUNNING'
  | 'SUCCEEDED'
  | 'FAILED'
  | 'CANCELED'

export interface ModelTrainingRunLog {
  id: string
  level: string
  message: string
  createdAt: string
}

/**
 * The run's split spec (MODEL-FLOW-012 audit). `{method: 'chronological',
 * ratio}` is written at launch time REGARDLESS of algorithm
 * (model-run-launch.authorized.service.ts hardcodes 'chronological' as a
 * placeholder); the remaining keys — and, for lstm/gru,
 * `method: 'chronological_windowed'` plus `sequence_length` — arrive only
 * via the container's own POST /complete, so a FAILED run (which never
 * reaches /complete) keeps the 2-key placeholder shape forever. Treat
 * everything past `ratio` as absent, not zero.
 *
 * MODEL-FLOW-009-T04. `train_rows`/`test_rows`/`labelled_rows` are WINDOW
 * counts, not row counts, when `method` is 'chronological_windowed' —
 * train.py's own split_spec comment states this; this type does not
 * encode it further (a single loose interface, matching this file's
 * existing convention, rather than a true discriminated union).
 */
/** MODEL-FLOW-016-T04/T11. `cv_folds.json` verbatim — snake_case, matching
 *  every other python-passthrough JSON blob this file leaves unmapped
 *  (`metrics`, `holdoutMetrics`) rather than the wire-shape/camelCase
 *  split `RunPredictions` uses. `train_r2`/`train_rmse`/`train_mae` sit
 *  beside each fold's own `r2`/`rmse`/`mae` so overfitting is visible
 *  fold-by-fold, not just in the aggregate mean±std on `metrics`. */
export interface CvFoldRecord {
  fold: number
  cut_timestamp: string
  train_rows: number
  test_rows: number
  distinct: number
  r2: number
  rmse: number
  mae: number
  train_r2: number
  train_rmse: number
  train_mae: number
}

export interface RunCvFolds {
  algorithm: string
  n_splits: number
  folds: CvFoldRecord[]
}

export interface FeatureImportanceEntry {
  name: string
  /** Always non-negative — for a coefficient method this is `abs(coefficient)`,
   *  never the signed value, so ranking and "share of total" stay meaningful. */
  importance: number
  /** Present only for a coefficient method ('coefficient'/'pls-coefficient')
   *  — the signed value, absent for 'impurity' where no such quantity exists. */
  coefficient?: number | null
}

/**
 * MODEL-FLOW-019-T09. `method` decides calibration — "impurity"
 * (feature_importances_), "coefficient" (raw coef_), or "pls-coefficient"
 * (coef_ on a latent-component projection, kept distinct from "coefficient":
 * never the same quantity). `standardized` is only meaningful for a
 * coefficient method (`null` for "impurity") — a coefficient over unscaled
 * inputs ranks by unit, not by influence (AC27), which is why the reader
 * must refuse to rank when this is `false` rather than silently mis-ranking.
 */
export interface RunFeatureImportance {
  algorithm: string
  method: string
  standardized: boolean | null
  scaling_methods: string[]
  features: FeatureImportanceEntry[]
}

export interface PermutationFeatureImportanceEntry {
  name: string
  /** The CLAMPED value (`max(0, importance_raw)`) — safe to sum for a share
   *  column. Never abs() — a negative drop means "no contribution". */
  importance: number
  /** The signed mean drop across `n_repeats` reshuffles, unclamped. */
  importance_raw: number
  /** Population std (ddof=0) across repeats. REQUIRED — a permutation
   *  figure never renders without its spread. */
  std: number
}

/**
 * MODEL-FLOW-023-T10. A SECOND, independent artifact from
 * `RunFeatureImportance` above — a signed, population-scored drop, never
 * merged into that always-non-negative fit-internal shape. `scored_on` is
 * read VERBATIM off the artifact, never derived from a run's CV/scoring
 * phase — one method can span two populations across different runs
 * (MODEL-FLOW-019 records that exact derivation added and removed five
 * times under different names).
 */
export interface RunPermutationImportance {
  algorithm: string
  method: string
  scored_on: string
  /** MODEL-FLOW-023-T10/AC16. The scored population's own size — a WINDOW
   *  count for a sequence run, never a row count. */
  n: number
  metric: string
  n_repeats: number
  baseline_score: number
  features: PermutationFeatureImportanceEntry[]
}

export interface ModelRunSplitSpec {
  method: 'chronological' | 'chronological_windowed'
  ratio: number
  cut_timestamp?: string
  sequence_length?: number
  train_rows?: number
  test_rows?: number
  source_rows?: number
  labelled_rows?: number
}

/**
 * Widened by MODEL-FLOW-012 to match what the backend already returns —
 * listDraftRunsService/getDraftRunService only ever omit `tokenHash`; every
 * other run column reaches the browser. This interface was the narrow part,
 * not the API (see that feature's T01/T03 notes in docs/feature_list.json).
 */
export interface ModelTrainingRun {
  id: string
  status: ModelRunStatus
  failureReason: string | null
  datasetId: string
  goldArtifactId: string
  artifactChecksum: string
  featureSpecKey: string | null
  targetY: string
  algorithm: string
  hyperparameters: Record<string, unknown>
  seed: number
  splitSpec: ModelRunSplitSpec
  imageDigest: string
  modelKey: string | null
  metrics: Record<string, unknown> | null
  holdoutMetrics: Record<string, unknown> | null
  /** MODEL-FLOW-013-T05a. Present only for the algorithms train.py can
   *  extract a real loss trajectory from — mode A/B render selection reads
   *  this, never the algorithm name. */
  lossHistoryKey: string | null
  /** MODEL-FLOW-016-T04/T05a. Set only by `complete()` for a Cross-
   *  Validation run — the durable, typed signal for CV render mode (never
   *  `splitSpec.method`, never the algorithm name). Null on an ordinary
   *  run, which already scores its holdout inline during training. */
  cvFoldsKey: string | null
  /** MODEL-FLOW-016-T06/T07. Null pre-scoring on a CV run (there is no
   *  test-split predictions file for CV — see `use-draft-run-evaluation`'s
   *  CV branch); set once the separate scoring phase completes. An
   *  ordinary (non-CV) run has this set at training `complete()` time,
   *  same as before this feature. */
  predictionsKey: string | null
  /** MODEL-FLOW-019-T20. A non-CV run's own scored holdout series —
   *  always null until this run's scoring phase completes, for EITHER run
   *  kind: a CV run's scored holdout still lands in `predictionsKey`
   *  (unchanged from -016-T07, since that column is unused by CV until
   *  scored), so this column is populated for a non-CV run only. Never
   *  read this to decide CV-ness — use `cvFoldsKey`. */
  holdoutPredictionsKey: string | null
  /** MODEL-FLOW-016-T07. Non-null only while a scoring container is
   *  in flight for this run — its ONLY purpose is letting the UI poll
   *  "scoring is currently running" (mirrors `containerId` for training). */
  scoringContainerId: string | null
  /** CONTAINER-QUEUE-001. Set while scoring waits for compute capacity. */
  scoringQueuedAt?: string | null
  /** Training runs queued ahead of this one; null unless it is queued. */
  queuedAhead?: number | null
  /** MODEL-FLOW-016-T11. Attached by `getDraftRunService` (never a second
   *  endpoint — mirrors the `lossHistory` precedent) when `cvFoldsKey` is
   *  set; `undefined` on a list-endpoint row (`ModelTrainingRunListItem`
   *  never attaches it), `null` on a `get()` row for a non-CV run OR when
   *  the read itself soft-failed. Never conflate the two — a per-fold
   *  table has nothing to show in either case, but only `null` after a
   *  `get()` call means "this really is/was checked". */
  cvFolds?: RunCvFolds | null
  /** MODEL-FLOW-038. Attached by `getDraftRunService` for a SUCCEEDED run of a
   *  grid-search job; `null` for every other run, or when the read soft-failed.
   *  `undefined` on a list-endpoint row. */
  gridSearch?: RunGridSearch | null
  /** MODEL-FLOW-038. Set by the draft run LIST: true when this run belongs to
   *  a grid-search job, so a card fetches `gridSearch` (via `get()`) only for
   *  those. Absent on a payload from before it, read as false. */
  isGridSearch?: boolean
  /** MODEL-FLOW-019-T09. Set only for the algorithms
   *  images/trainer/app/importance.py can read a real per-feature quantity
   *  from — null for every other algorithm, and null for a run trained
   *  before this column existed. */
  featureImportanceKey: string | null
  /** MODEL-FLOW-019-T09. Attached by `getDraftRunService` (mirrors the
   *  `cvFolds` precedent immediately above) when `featureImportanceKey` is
   *  set; `undefined` on a list-endpoint row, `null` on a `get()` row for a
   *  run with no importance recorded OR when the read itself soft-failed —
   *  a Step 5 reader has nothing to show in either case, but only `null`
   *  after a `get()` call means "this really was checked". */
  featureImportance?: RunFeatureImportance | null
  /** MODEL-FLOW-023-T10. Set only for the strategy that scores a
   *  permutation population — lstm/gru's windowed test split today; null
   *  for every other run, the same honest-legacy-null pattern
   *  `featureImportanceKey` above uses. */
  permutationImportanceKey: string | null
  /** MODEL-FLOW-023-T10. Attached by `getDraftRunService`, same soft-read
   *  shape as `featureImportance` immediately above. */
  permutationImportance?: RunPermutationImportance | null
  /**
   * MODEL-FLOW-014-T06's frozen `/split-stats` sidecar — what the Split
   * Distribution panel was showing when this run was launched. Already sent
   * by both run endpoints (they omit only `tokenHash`); this interface was
   * the narrow part, the same gap MODEL-FLOW-012's own T01/T03 found for
   * every other column.
   *
   * SURFACED BY MODEL-FLOW-020-T04 for its two size figures. Only
   * `source_rows` and `distinct_labelled_values` are typed here, of the
   * dozen-odd keys the sidecar holds: those two are the pair whose
   * divergence sizes a model (up to 260x apart on this system's own data),
   * and typing the rest would invite a second reader of a record whose
   * shape belongs to MODEL-FLOW-014.
   *
   * `null` on a run launched before that feature, and on one whose
   * fire-and-forget freeze never landed — the write is deliberately not in
   * the launch transaction, so its absence is normal rather than a fault.
   */
  splitStats: {
    source_rows: number
    distinct_labelled_values: number
  } | null
  /**
   * MODEL-FLOW-019-T31. The feature subset this run was ASKED to train on, in
   * ranking order — `null` (every ordinary run) means "every column the
   * artifact offers". This is the REQUEST; what the run actually used is its
   * manifest's own `feature_columns`, which is where the sweep table reads
   * each row's `n` from. The container refuses a named column it does not
   * have, so the two agree or the run failed.
   */
  featureColumns: string[] | null
  /**
   * MODEL-FLOW-019-T31. Groups the rows of one feature-count sweep; `null`
   * for every ordinary run. Typed as REQUIRED rather than optional for the
   * same reason `splitStats` above is — a caller that forgot to map it would
   * render a sweep member with no ladder beneath it, and nothing would fail.
   */
  sweepId: string | null
  /**
   * MODEL-FLOW-019-T31 / AC66. The run whose recorded importance produced the
   * ranking this sweep's rows share — named beside the table so the ordering
   * is never presented as having come from nowhere. `null` off a sweep.
   */
  sweepSeedRunId: string | null
  candidateJobId: string | null
  createdAt: string
  startedAt: string | null
  finishedAt: string | null
  logs: ModelTrainingRunLog[]
}

/** The list endpoint sends no `logs` — only `get` for a single run does. */
export type ModelTrainingRunListItem = Omit<ModelTrainingRun, 'logs'>

/**
 * CORRECTED — this used to be narrower than `store/model-pipeline.ts`'s full
 * `Algorithm` catalogue, on the claim that train.py's `build_model`
 * implemented only 10 of 12 and `lstm`/`gru` were still deferred. That
 * shipped before MODEL-FLOW-009-T04 landed the windowing pipeline;
 * `build_model` (images/trainer/app/models.py) has built a real
 * `SequenceRegressor` for both since, and a plain single run trains them
 * live (MODEL-FLOW-023-T10's own verify script). All 12 are valid here now.
 *
 * The ONE place lstm/gru are still genuinely refused is a candidate job
 * (`CandidateInput.algorithm` below, which reuses this same type) —
 * model-candidate-job.authorized.service.ts 400s a sequence-algorithm
 * candidate outright, and no TUNING_GRID entry exists to expand one into a
 * phase-2 shortlist. That refusal is real and stays a caller's job to
 * enforce (use-model-training.ts's `toBackendAlgorithm`,
 * `forCandidateJob`), same discipline this comment originally named
 * (MODEL-FLOW-003-T10) — refuse client-side rather than send it and let
 * the container or the candidate-job service fail.
 */
export interface CreateDraftRunInput {
  goldArtifactId: string
  targetY: string
  algorithm:
    | 'ols'
    | 'ridge'
    | 'svm'
    | 'mlp'
    | 'grp'
    | 'pls'
    | 'random_forest'
    | 'extra_trees'
    | 'lightgbm'
    | 'xgboost'
    | 'lstm'
    | 'gru'
  hyperparameters?: Record<string, unknown>
  /** A FRACTION (0.5-0.95), never a percentage — same boundary rule as
   * PatchModelDraftInput.splitRatio. Mutually exclusive with `nSplits` —
   * matches CreateTrainingRunSchema's own .refine() server-side. */
  trainTestSplit?: number
  /** MODEL-FLOW-016-T10. Present => Cross-Validation (2-10 expanding
   * folds); absent => the ordinary chronological `trainTestSplit` above. */
  nSplits?: number
  seed?: number
  /** MODEL-FLOW-014-T06. The Split Distribution panel's tag selection at
   * launch, so the frozen splitStats sidecar matches what was displayed. */
  splitStatsTags?: string[]
  /** MODEL-FLOW-019-T31. One row of a feature-count sweep: the exact columns
   * to train on, in ranking order. The container REFUSES a column the
   * artifact lacks rather than intersecting, so a row's `n` is always the
   * number it claims. Omitted => every column, which is every other caller. */
  featureColumns?: string[]
  /** MODEL-FLOW-019-T31. Groups the runs of one sweep into one curve. */
  sweepId?: string
  /** MODEL-FLOW-019-T31 / AC66. The run whose importance produced the shared
   * ranking, so every row can name its seed. */
  sweepSeedRunId?: string
}

const runsBase = (draftId: string) => `${one(draftId)}/runs`
const oneRun = (draftId: string, runId: string) =>
  `${runsBase(draftId)}/${encodeURIComponent(runId)}`

/**
 * MODEL-FLOW-019-T20. WHICH population a predictions request asks for, in
 * the WIRE's own spelling — deliberately `'test'`, not `lib/metric-source`'s
 * display-side `'test-split'`. These are two vocabularies on purpose: this
 * one is a query-parameter value the backend's own zod enum pins
 * (`PredictionPopulationEnum`), and respelling it here to match a label
 * would silently 400 every request. The display vocabulary stays the one
 * `populationLabel`/`populationAxisLabel` own.
 *
 * WHICH COLUMN backs each is a per-run fact resolved server-side
 * (`predictionKeyFor`), never here: a CV run's `predictionsKey` IS its
 * holdout, a non-CV run's is its test split.
 *
 * MODEL-FLOW-028. `'cv-oof'` is a CV run's OUT-OF-FOLD series: each expanding
 * fold's test rows as predicted by that fold's own model. It is a third
 * population, not a test split or a holdout, and describes the configuration
 * rather than the refit that ships. Draft route only.
 */
export type PredictionPopulation = 'test' | 'holdout' | 'cv-oof'

/**
 * A training run's predictions for one population, parsed (MODEL-FLOW-004).
 * Every scalar (`rowCount`, `residualSd`, the y ranges) is computed server-side
 * over the FULL frame — this endpoint has no decimation branch, so
 * `rowCount === points.length` always. `residualRmseCheck` is a cross-check
 * against the run's own `metrics.rmse`, not a second source of truth to
 * display — Step 4 shows `ModelTrainingRun.metrics`.
 */
export interface RunPredictionPoint {
  timestamp: string
  yTrue: number
  yPred: number
}

export interface RunPredictions {
  sourceKey: string
  rowCount: number
  residualSd: number
  residualRmseCheck: number
  yTrueMin: number
  yTrueMax: number
  yPredMin: number
  yPredMax: number
  points: RunPredictionPoint[]
  /** From the run's manifest — the leakage guard's own record. Null when no
   *  manifest was recorded (predates MODEL-FLOW-003-T08 or `manifestKey` is
   *  unset). */
  derivedFromTarget: string[] | null
  targetScaled: boolean | null
}

/** Wire shape is snake_case (the python service's own convention) — mapped
 *  once here so every other caller works in the client's camelCase. */
export interface RunPredictionsWire {
  source_key: string
  row_count: number
  residual_sd: number
  residual_rmse_check: number
  y_true_min: number
  y_true_max: number
  y_pred_min: number
  y_pred_max: number
  points: { timestamp: string; y_true: number; y_pred: number }[]
  derived_from_target: string[] | null
  target_scaled: boolean | null
}

export function toRunPredictions(wire: RunPredictionsWire): RunPredictions {
  return {
    sourceKey: wire.source_key,
    rowCount: wire.row_count,
    residualSd: wire.residual_sd,
    residualRmseCheck: wire.residual_rmse_check,
    yTrueMin: wire.y_true_min,
    yTrueMax: wire.y_true_max,
    yPredMin: wire.y_pred_min,
    yPredMax: wire.y_pred_max,
    points: wire.points.map(p => ({
      timestamp: p.timestamp,
      yTrue: p.y_true,
      yPred: p.y_pred,
    })),
    derivedFromTarget: wire.derived_from_target,
    targetScaled: wire.target_scaled,
  }
}

/**
 * MODEL-FLOW-017-T02/T03. One run's DECIMATED series, or its failure — the
 * batch counterpart of `RunPredictions` above. `error` non-null means every
 * numeric field is `null` and `points` is empty; `runId` is resolved
 * server-side from the `predictionsKey` the caller asked for, so the client
 * never has to re-match a source key back to a run itself.
 */
export interface RunPredictionsBatchItem {
  runId: string | null
  sourceKey: string
  rowCount: number | null
  residualSd: number | null
  /** SD of the lab values (y_true) over the full frame; null when absent
   *  (older python, or an unreadable run). */
  yTrueSd?: number | null
  /** SD of the predictions (y_pred) over the full frame — the figure the
   *  compare table's SD column and the SD criteria read. */
  yPredSd?: number | null
  residualRmseCheck: number | null
  yTrueMin: number | null
  yTrueMax: number | null
  yPredMin: number | null
  yPredMax: number | null
  points: RunPredictionPoint[]
  /** True count exceeded what was returned — see `points.length` for what
   *  actually rendered. State this in the chart, per DraftScatterResult's
   *  own "N of M shown" precedent. */
  downsampled: boolean
  error: string | null
}

export interface RunPredictionsBatchResult {
  results: RunPredictionsBatchItem[]
}

interface RunPredictionsBatchItemWire {
  source_key: string
  row_count: number | null
  residual_sd: number | null
  y_true_sd?: number | null
  y_pred_sd?: number | null
  residual_rmse_check: number | null
  y_true_min: number | null
  y_true_max: number | null
  y_pred_min: number | null
  y_pred_max: number | null
  points: { timestamp: string; y_true: number; y_pred: number }[]
  downsampled: boolean
  error: string | null
  runId: string | null
}

interface RunPredictionsBatchWire {
  results: RunPredictionsBatchItemWire[]
}

function toRunPredictionsBatch(
  wire: RunPredictionsBatchWire,
): RunPredictionsBatchResult {
  return {
    results: wire.results.map(item => ({
      runId: item.runId,
      sourceKey: item.source_key,
      rowCount: item.row_count,
      residualSd: item.residual_sd,
      yTrueSd: item.y_true_sd ?? null,
      yPredSd: item.y_pred_sd ?? null,
      residualRmseCheck: item.residual_rmse_check,
      yTrueMin: item.y_true_min,
      yTrueMax: item.y_true_max,
      yPredMin: item.y_pred_min,
      yPredMax: item.y_pred_max,
      points: item.points.map(p => ({
        timestamp: p.timestamp,
        yTrue: p.y_true,
        yPred: p.y_pred,
      })),
      downsampled: item.downsampled,
      error: item.error,
    })),
  }
}

// ── Candidate jobs (MODEL-FLOW-005, generalized by MODEL-FLOW-013) ─────────
// Algorithm sweep ("Find Best Model") or hyperparameter search over
// draft-scoped runs, mirroring modelDraftRunService's shape one level up —
// same `authorized/model-drafts` prefix, same envelope.

export type ModelCandidateJobStatus = ModelRunStatus
export type ModelCandidateJobKind =
  | 'HYPERPARAMETER_SEARCH'
  | 'ALGORITHM_SWEEP'
  /** MODEL-FLOW-013-T11. Phase 1 sweeps the selected algorithms; phase 2
   *  (appended server-side once phase 1 exhausts) tunes phase 1's winner via
   *  a curated shortlist — see `CandidateResult.phase` below. */
  | 'SWEEP_THEN_TUNE'

/**
 * MODEL-FLOW-038. One ranked combination of a grid-search run. `params` holds
 * only the keys the grid varied; `hyperparameters` is the full record it ran.
 * Scores are the ranking metric itself (RMSE or MAE) — lower is better.
 */
export interface GridSearchCombination {
  rank: number
  params: Record<string, unknown>
  hyperparameters: Record<string, unknown>
  mean_score: number
  std_score: number
  mean_fit_time: number
}

/** MODEL-FLOW-038. A grid-search run's `grid_search_results.json`. */
export interface RunGridSearch {
  algorithm: string
  ranking_metric: 'rmse' | 'mae' | string
  /** True when scored over CV folds, false for the one chronological fold. */
  cv: boolean
  n_folds: number
  n_combinations: number
  grid: Record<string, unknown[]>
  best: GridSearchCombination
  /** Every combination, best first. */
  combinations: GridSearchCombination[]
}

export interface CandidateInput {
  algorithm: CreateDraftRunInput['algorithm']
  hyperparameters: Record<string, unknown>
}

export interface CreateCandidateJobInput {
  goldArtifactId: string
  targetY: string
  trainTestSplit?: number
  /** MODEL-FLOW-029. Cross-validate every candidate with k expanding folds.
   *  HYPERPARAMETER_SEARCH only and exclusive with `trainTestSplit` — the
   *  server refuses either violation. */
  nSplits?: number
  /** MODEL-FLOW-035. The metric `bestRunId` is chosen by — the wizard's Loss
   *  function. Omitted = RMSE. */
  rankingMetric?: 'rmse' | 'mae'
  kind: ModelCandidateJobKind
  candidates: CandidateInput[]
  /** MODEL-FLOW-020-T04/T02. The two dataset size figures as this form saw
   *  them, taken straight off the `/split-stats` response Step 3 has already
   *  fetched: `sizedRowCount` is its `source_rows`, `sizedDistinctLabelled`
   *  its `distinct_labelled_values` — the only two fields that endpoint
   *  guarantees in both ratio and CV mode.
   *
   *  `sizedDistinctLabelled` NEEDS `sizedRowCount`; the server refuses the
   *  distinct count on its own. The reverse is the common case since
   *  MODEL-FLOW-024-T10: the size tier keys on rows, so until Apply has
   *  fetched split-stats (and always for lstm/gru, which never fetch them) the
   *  job sends the dataset's own row count alone, the figure the form sized
   *  its ranges from. Both absent now means a dataset with no row count on
   *  record — the honest null rather than a guess or a second artifact read
   *  onto the Start Training path. */
  sizedRowCount?: number
  sizedDistinctLabelled?: number
  /** MODEL-FLOW-026. Hyperparameter sets the user added by hand to Step 3's
   *  variant table, appended server-side AFTER the curated TUNING_GRID
   *  shortlist and filtered against it and the base, so a hand-typed
   *  duplicate cannot buy a second identical fit.
   *
   *  HYPERPARAMETER_SEARCH ONLY — the server refuses it on any other `kind`,
   *  because a SWEEP_THEN_TUNE job builds its tuning phase after the winner
   *  is known, from the job row, and this field is not stored there. */
  extraVariants?: Record<string, unknown>[]
  /** MODEL-FLOW-038. A real GridSearchCV: the value lists ONE trainer run
   *  crosses. HYPERPARAMETER_SEARCH with one tabular candidate only, never
   *  beside `extraVariants` — the server refuses both. */
  paramGrid?: Record<string, Array<string | number | boolean | null>>
}

/** One candidate's own outcome, resolved against its run row server-side
 *  (MODEL-FLOW-013-T06) — `runId` is null until this candidate's turn to
 *  launch, `status` is `'PENDING'` for that same case. */
export interface CandidateResult {
  runId: string | null
  algorithm: string
  hyperparameters: Record<string, unknown>
  /** MODEL-FLOW-013-T11. 1 (the sweep) or 2 (SWEEP_THEN_TUNE's tune-the-
   *  winner phase). Always present in the server response (defaults to 1
   *  server-side for a candidate written before this field existed). */
  phase: number
  status: ModelRunStatus | 'PENDING'
  failureReason: string | null
  metrics: { r2: number | null; rmse: number | null; mae: number | null } | null
  trainMetrics: {
    r2: number | null
    rmse: number | null
    mae: number | null
  } | null
  lossHistoryKey: string | null
  /** MODEL-FLOW-013-T05a/T07. The render mode is a property of the RUN —
   *  present iff `lossHistoryKey` is, never keyed off `algorithm`. Null
   *  means mode B (paired train/test marks), regardless of algorithm. */
  lossHistory: {
    algorithm: string
    metric: string
    series: Record<string, number[]>
  } | null
  /** MODEL-FLOW-017-T03. A pointer only — the client resolves its OWN batch
   *  of runIds from `predictionsKey !== null` and fetches every series in
   *  one call (`modelDraftRunService.predictionsBatch`), rather than this
   *  job response embedding the series inline the way it does for
   *  `lossHistory` (a chart's full series is much larger than a loss
   *  curve's few hundred floats). */
  predictionsKey: string | null
  /** Present on a CV candidate. Combined with `predictionsKey`, tells the
   *  client whether a non-null predictionsKey is a test-split series or a
   *  scored holdout — see MODEL-FLOW-016 AC5's 2026-09-04 amendment. */
  cvFoldsKey: string | null
  /** MODEL-FLOW-019-T20 follow-up. A non-CV candidate's own scored holdout
   *  series — null until its scoring phase completes, for EITHER run kind
   *  (a CV candidate's scored holdout still lands in `predictionsKey`
   *  above; see that field's own doc comment). Never read this to decide
   *  CV-ness — use `cvFoldsKey`. Feeds `holdoutSeriesAbsenceOf`
   *  (`lib/metric-source.ts`), which is what tells the holdout overlay
   *  chart it has a score but no series to plot — the state 188 of this
   *  system's 252 SUCCEEDED runs are actually in. */
  holdoutPredictionsKey: string | null
  /** Non-null while a CV candidate's holdout-scoring phase is in flight. */
  scoringContainerId: string | null
  /** CONTAINER-QUEUE-001. Set while scoring waits for compute capacity. */
  scoringQueuedAt?: string | null
  /** Training runs queued ahead of this one; null unless it is queued. */
  queuedAhead?: number | null
  /** MODEL-FLOW-019-T02. Every figure this candidate can honestly show,
   *  each carrying the SOURCE it is a figure of — the run's own test split,
   *  the dataset's raw validation holdout (with the counts its missing rate
   *  is computed from), or a CV fold estimate (a mean with its spread, and
   *  no bare `rmse` to misread as a measurement). Empty for a candidate
   *  with no run yet. `metrics`/`trainMetrics` above are the same numbers
   *  WITHOUT their source and stay only because -013-T07's charts and
   *  -017's cards already read them; new readers use this. */
  sourcedMetrics: SourcedMetrics[]
  /** MODEL-FLOW-019-T02. Why a SUCCEEDED candidate shows no holdout figure
   *  — three facts with three different next actions, never one blank cell.
   *  Null when a figure is present, or when the run has produced nothing at
   *  all yet. */
  holdoutAbsence: HoldoutAbsence | null
  /** MODEL-FLOW-038. Set on a grid-search job's one candidate: the value
   *  lists it searched. `hyperparameters` above is then the WINNING
   *  combination once the run succeeded. Null for every other candidate. */
  paramGrid?: Record<string, unknown[]> | null
  /** MODEL-FLOW-038. Every combination the search tried, ranked. Null until
   *  the run succeeds, and for every non-grid candidate. */
  gridSearch?: RunGridSearch | null
}

export interface ModelCandidateJob {
  id: string
  modelDraftId: string
  targetY: string
  goldArtifactId: string
  trainTestSplit: number | null
  /** MODEL-FLOW-029. k for a cross-validated search, whose `bestRunId` is
   *  the lowest mean CV RMSE rather than test RMSE. Null/absent = not CV. */
  nSplits?: number | null
  /** MODEL-FLOW-035. The metric `bestRunId` was chosen by ('rmse' | 'mae';
   *  a CV job uses the fold mean). Absent on a payload from before it. */
  rankingMetric?: string
  kind: ModelCandidateJobKind
  totalRuns: number
  completedRuns: number
  status: ModelCandidateJobStatus
  failureReason: string | null
  currentRunId: string | null
  bestRunId: string | null
  bestRmse: number | null
  selectedRunId: string | null
  createdAt: string
  startedAt: string | null
  finishedAt: string | null
  candidates: CandidateResult[]
}

const candidateJobsBase = (draftId: string) => `${one(draftId)}/candidate-jobs`
const oneCandidateJob = (draftId: string, jobId: string) =>
  `${candidateJobsBase(draftId)}/${encodeURIComponent(jobId)}`

export const modelDraftCandidateJobService = {
  create: (
    draftId: string,
    body: CreateCandidateJobInput,
  ): Promise<ApiResponse<ModelCandidateJob>> =>
    fetchClient(candidateJobsBase(draftId), {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  get: (
    draftId: string,
    jobId: string,
  ): Promise<ApiResponse<ModelCandidateJob>> =>
    fetchClient(oneCandidateJob(draftId, jobId), { method: 'GET' }),

  /** Stop an in-flight job and kill its running container. The server marks
   *  the job CANCELED first so no further candidate launches; candidates that
   *  already succeeded are kept. A terminal job comes back unchanged. */
  cancel: (
    draftId: string,
    jobId: string,
  ): Promise<ApiResponse<ModelCandidateJob>> =>
    fetchClient(`${oneCandidateJob(draftId, jobId)}/cancel`, {
      method: 'POST',
    }),

  /** MODEL-FLOW-013-T08. Refused server-side unless the job is terminal and
   *  runId names one of its own SUCCEEDED candidates. */
  select: (
    draftId: string,
    jobId: string,
    runId: string,
  ): Promise<ApiResponse<ModelCandidateJob>> =>
    fetchClient(`${oneCandidateJob(draftId, jobId)}/select`, {
      method: 'POST',
      body: JSON.stringify({ runId }),
    }),
}

export const modelDraftRunService = {
  create: (
    draftId: string,
    body: CreateDraftRunInput,
  ): Promise<ApiResponse<ModelTrainingRun>> =>
    fetchClient(runsBase(draftId), {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  /** MODEL-FLOW-012 — every run for the run picker, most-recent-first (server order). */
  list: (draftId: string): Promise<ApiResponse<ModelTrainingRunListItem[]>> =>
    fetchClient(runsBase(draftId), { method: 'GET' }),

  get: (
    draftId: string,
    runId: string,
  ): Promise<ApiResponse<ModelTrainingRun>> =>
    fetchClient(oneRun(draftId, runId), { method: 'GET' }),

  /** Stop a single in-flight run and kill its container. A terminal run comes
   *  back unchanged. */
  cancel: (
    draftId: string,
    runId: string,
  ): Promise<ApiResponse<ModelTrainingRun>> =>
    fetchClient(`${oneRun(draftId, runId)}/cancel`, { method: 'POST' }),

  predictions: async (
    draftId: string,
    runId: string,
    population: PredictionPopulation = 'test',
  ): Promise<ApiResponse<RunPredictions>> => {
    const res: ApiResponse<RunPredictionsWire> = await fetchClient(
      `${oneRun(draftId, runId)}/predictions?population=${population}`,
      { method: 'GET' },
    )
    return { ...res, data: toRunPredictions(res.data) }
  },

  /**
   * MODEL-FLOW-017-T02/T03. Decimated actual/predicted series for every run
   * in `runIds`, one call — Step 4's overlay + small-multiple charts. A run
   * that is not SUCCEEDED or has no predictions artifact is silently absent
   * from `results`, not an error; a run whose series could not be read
   * still has an entry, with `error` set. Empty `runIds` short-circuits
   * without a request — there is nothing to ask for.
   */
  predictionsBatch: async (
    draftId: string,
    runIds: string[],
    population: PredictionPopulation = 'test',
  ): Promise<ApiResponse<RunPredictionsBatchResult>> => {
    if (runIds.length === 0) {
      return {
        statusCode: 200,
        message: 'No run ids requested',
        type: 'SUCCESS',
        data: { results: [] },
      }
    }
    const res: ApiResponse<RunPredictionsBatchWire> = await fetchClient(
      `${runsBase(draftId)}/predictions/batch?runIds=${runIds
        .map(encodeURIComponent)
        .join(',')}&population=${population}`,
      { method: 'GET' },
    )
    return { ...res, data: toRunPredictionsBatch(res.data) }
  },

  /** MODEL-FLOW-016-T07/T11, widened by MODEL-FLOW-019-T20. Triggers a run's
   *  separate holdout-scoring phase — no longer CV-only: training computes a
   *  non-CV run's holdout AGGREGATE inline but discards the per-row frame,
   *  and this is how that frame gets produced. Still refused server-side for
   *  a run already scoring, a non-SUCCEEDED run, or a dataset with no
   *  validation holdout (`triggerScoringService`'s own checks). Poll `get()`
   *  afterwards for `scoringContainerId` (in flight) / `holdoutMetrics` plus
   *  `predictionsKey` (CV) or `holdoutPredictionsKey` (non-CV) — same cadence
   *  as training's own poll loop. */
  score: (
    draftId: string,
    runId: string,
  ): Promise<ApiResponse<{ runId: string; scoring: true }>> =>
    fetchClient(`${oneRun(draftId, runId)}/score`, { method: 'POST' }),
}
