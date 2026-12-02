import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { readGridSearch } from '@/lib/grid-search-results';
import { notificationHeadline } from '@/lib/notification-headline';
import { PrismaService, PrismaTypes, PrismaModels } from '@softsensor/prisma';
import { AppException } from '@softsensor/common';
import {
  CreateCandidateJobDto,
  SelectCandidateDto,
} from './dto/model-candidate-job.authorized.dto';
import { CreateTrainingRunDto } from './dto/model-run.authorized.dto';
import { ModelRunLaunchAuthorizedService } from './model-run-launch.authorized.service';
import { ModelRunAutoScoreAuthorizedService } from './model-run-auto-score.authorized.service';
import {
  getRunLossHistory,
  getRunManifest,
} from '@/lib/python-preprocess-client';
import {
  distinctExtraVariants,
  tuningCandidatesFor,
  type DatasetSize,
} from '@/lib/tuning-grid';
import {
  buildModelVersionData,
  nextModelVersionNumber,
} from '@/lib/model-version-from-run';
import { findHoldoutArtifact } from '@/lib/holdout-artifact';
import { NotificationOutboxService } from '@/api/v1/notification/core/notification-outbox.service';

/**
 * MODEL-FLOW-019-T02. A metric's SOURCE travels with its value, on the wire
 * — a tagged shape, never a second parallel `holdoutMetrics` field beside
 * `metrics`/`trainMetrics` that a renderer could pick the wrong one of.
 * Three sources, three different claims about a model: the run's own TEST
 * SPLIT (same cleaned artifact it trained on), the dataset's raw validation
 * HOLDOUT (rows no fit ever saw — carried with its own row/dropped counts,
 * per DS-LAKE-018-T05, because under that feature's no-imputation decision a
 * hole reaches predict() and depresses the score for reasons that are not
 * the model's fault), and a CV FOLD ESTIMATE (a mean WITH its spread, an
 * estimate of the configuration rather than a measurement of the shipped
 * model — deliberately carrying no bare `rmse` field, since a real CV run's
 * `metrics` has none either).
 *
 * `metrics`/`trainMetrics` below are UNCHANGED: MODEL-FLOW-013-T07's charts
 * and MODEL-FLOW-017's shipped Step 4 read them, and this task adds a
 * source-carrying view rather than reshaping what already works.
 */
type MetricTriple = {
  r2: number | null;
  rmse: number | null;
  mae: number | null;
};

type SourcedMetrics =
  | ({ source: 'test-split' } & MetricTriple)
  | ({
      source: 'holdout';
      rowCount: number | null;
      droppedUnlabelled: number | null;
      droppedBadFeatures: number | null;
    } & MetricTriple)
  | {
      source: 'cv-fold-estimate';
      nSplits: number | null;
      mean: MetricTriple;
      std: MetricTriple;
    };

/**
 * Why a SUCCEEDED run shows no holdout figure — three facts with three
 * different next actions (MODEL-FLOW-019 AC11), never one blank cell:
 * `no-dataset-holdout` (this dataset never had one — the common case, not
 * an error), `not-scored-yet` (a CV run awaiting its own scoring phase —
 * the next action is to trigger it), `not-recorded` (the dataset HAS a
 * holdout and this run still carries no figure: trained before the replay
 * fix landed 2026-09-01, or a replay that failed — this one hides a real
 * defect if it renders as a blank). Null when a figure IS present, or when
 * the run is not SUCCEEDED and has nothing of any kind to explain yet.
 */
type HoldoutAbsence = 'no-dataset-holdout' | 'not-scored-yet' | 'not-recorded';

interface Candidate {
  algorithm: string;
  hyperparameters: Record<string, unknown>;
  /**
   * MODEL-FLOW-013-T11. 1 (the sweep) or 2 (the tune-the-winner phase,
   * SWEEP_THEN_TUNE only). Stamped server-side ONLY — `CandidateSchema` has
   * no `phase` field, so a client can never author this. Absent on a row
   * written before this field existed; every reader treats that as phase 1
   * (`candidate.phase ?? 1`).
   */
  phase?: number;
  /**
   * MODEL-FLOW-038. Present only on a grid-search job's single candidate:
   * the value lists `GridSearchCV` crosses inside ONE trainer run. `claim()`
   * reads it back off the job row and puts it on the run spec.
   */
  paramGrid?: Record<string, Array<string | number | boolean | null>>;
}

/**
 * `ModelRunLaunchAuthorizedService.launchDraftRun`'s actual return shape
 * (it `omit`s `tokenHash`). Every `let X;` below that this type annotates
 * is assigned exactly once, inside a `try { X = await ... } catch { return;
 * }` — `@typescript-eslint`'s type-aware checker does not narrow an
 * unannotated `let` through that shape, so a bare `let job;`/`let nextRun;`
 * resolves as `any` at every later use (`job.id`, `nextRun.id`, …), even
 * though `tsc` itself infers the real type fine. An explicit annotation
 * here is what makes the difference, not a behavior change.
 */
type LaunchedRun = Omit<PrismaModels.ModelTrainingRunModel, 'tokenHash'>;

/**
 * MODEL-FLOW-005, generalized by MODEL-FLOW-013-T03. Originally "fine-tuning"
 * = a hyperparameter search: one algorithm, one artifact, one split, N
 * hyperparameter sets tried in sequence, best kept
 * (decisions.fine_tuning_undefined, 2026-08-25). Now a CANDIDATE job: N
 * candidates, each `{algorithm, hyperparameters}` — a hyperparameter search
 * repeats the same algorithm on every candidate, an algorithm sweep varies
 * it ("Find Best Model"). No new spawn/claim/complete path exists — every
 * candidate is an ordinary `ModelTrainingRun`, tagged with `candidateJobId`,
 * launched through the exact machinery MODEL-FLOW-003 already built and
 * live-verified (`ModelRunLaunchAuthorizedService.launchDraftRun`). This
 * service only decides WHEN to launch the next one and WHICH run wins.
 *
 * Advancing a job is IDEMPOTENT and callable from two places, both handled
 * identically by `advanceJobForRun`: `ModelRunAuthorizedService.complete()`
 * calls it as a best-effort nudge the instant a candidate run's webhook
 * lands (the fast path), and `getJobService` calls it opportunistically on
 * every read (the reconciling path) — so a job whose nudge was lost (a crash
 * between the run's DB write and the nudge, the same class of gap
 * MODEL-FLOW-011-T04 already tracks for a single run) still advances the
 * next time anyone looks at it. Both paths funnel through one
 * compare-and-swap `updateMany` keyed on `(id, currentRunId, status)`, so
 * calling it twice for the same terminated run is a no-op the second time —
 * no separate locking, no queue.
 */
@Injectable()
export class ModelCandidateJobAuthorizedService {
  private readonly log = new Logger(ModelCandidateJobAuthorizedService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly runLaunch: ModelRunLaunchAuthorizedService,
    // MODEL-FLOW-019-T39. An ordinary injection, and it has to be a
    // service that depends on NOTHING in this file's own import graph —
    // see `ModelRunAutoScoreAuthorizedService`'s doc comment for the cycle
    // that an earlier shape (the method on the score service, resolved
    // lazily through ModuleRef) could not escape.
    private readonly autoScore: ModelRunAutoScoreAuthorizedService,
    // MODEL-SERVE-022-T03. RETRAIN_SUCCEEDED/RETRAIN_FAILED — MODEL-OWNED
    // jobs only (see `notifyRetrainTerminal`'s own guard). A draft-owned
    // (non-retrain) job's terminal status shares this same code, so every
    // call site below checks `job.modelId` before notifying.
    private readonly notifications: NotificationOutboxService,
  ) {}

  /** Best-effort. `modelId` is nullable because this same terminal-status
   *  code path is shared by draft-owned (non-retrain) jobs, which must
   *  never notify — the caller passes `null` for those and this is a
   *  silent no-op, never a thrown error. */
  private async notifyRetrainTerminal(
    modelId: string | null,
    outcome: 'RETRAIN_SUCCEEDED' | 'RETRAIN_FAILED',
    detail: string,
    versionNumber?: number,
  ): Promise<void> {
    if (!modelId) return;
    // MODEL-SERVE-022. The whole body is guarded — see
    // `InferenceWindowAuthorizedService.notifyDeployEvent`'s own comment
    // for why a fire-and-forget (`void`) caller needs this at the SOURCE.
    try {
      const model = await this.prisma.model.findUnique({
        where: { id: modelId },
        select: {
          name: true,
          workspace: { select: { id: true, name: true } },
        },
      });
      if (!model?.workspace) return;
      const now = new Date();
      await this.notifications.enqueueDiscrete({
        workspaceId: model.workspace.id,
        modelId,
        modelName: model.name,
        workspaceName: model.workspace.name,
        axis: null,
        event: outcome,
        severity: outcome === 'RETRAIN_FAILED' ? 'WARNING' : 'INFO',
        title: notificationHeadline({
          kind: outcome,
          modelName: model.name,
          versionNumber: versionNumber ?? null,
        }).headline,
        detail,
        at: now,
        eventKeySeed: `${outcome}:${now.getTime()}`,
      });
    } catch (err) {
      this.log.warn(
        `notifyRetrainTerminal(${outcome}) failed for model ${modelId}: ${(err as Error).message}`,
      );
    }
  }

  /**
   * MODEL-FLOW-019-T39. Score every candidate of a finished job against the
   * dataset's holdout, without waiting for anyone to find the Score action.
   *
   * DETACHED ON PURPOSE. Job completion is the caller, and a scoring spawn
   * must never be able to fail it or slow it down — `autoScoreRunsService`
   * already swallows and logs per-run failures, and this `.catch` covers
   * the resolution itself.
   */
  private autoScoreJobRuns(jobId: string) {
    void (async () => {
      const runs = await this.prisma.modelTrainingRun.findMany({
        where: {
          candidateJobId: jobId,
          status: 'SUCCEEDED',
          holdoutMetrics: { equals: PrismaTypes.DbNull },
        },
        select: { id: true },
      });
      if (runs.length === 0) return;
      await this.autoScore.autoScoreRunsService(runs.map((r) => r.id));
    })().catch((err: unknown) => {
      this.log.warn(
        `auto-score sweep failed for job ${jobId}: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    });
  }

  private isUniqueViolation(err: unknown): boolean {
    return (
      err instanceof PrismaTypes.PrismaClientKnownRequestError &&
      err.code === 'P2002'
    );
  }

  /**
   * The figure a job ranks its candidates on. MODEL-FLOW-029: a CV search's
   * runs carry no bare `rmse` (only `cv_*` fold aggregates), so a job with
   * `nSplits` ranks on `cv_rmse_mean` — the same mean Step 4's table ranks a
   * CV estimate on. Keyed on the JOB, never on a run happening to lack
   * `rmse`, so a sweep's or a retrain's ranking cannot change.
   */
  private extractRmse(metrics: unknown, isCvJob = false): number | null {
    return this.extractScore(metrics, 'rmse', isCvJob);
  }

  /**
   * MODEL-FLOW-035. The same figure for the metric the job ranks by (`rmse`
   * or `mae`, the wizard's Loss function): the run's own `<metric>`, or the
   * fold mean `cv_<metric>_mean` for a CV job. Both are errors, so lower is
   * better for either.
   */
  private extractScore(
    metrics: unknown,
    metric: string,
    isCvJob = false,
  ): number | null {
    if (!metrics || typeof metrics !== 'object') return null;
    const value = (metrics as Record<string, unknown>)[
      isCvJob ? `cv_${metric}_mean` : metric
    ];
    return typeof value === 'number' && Number.isFinite(value) ? value : null;
  }

  /** MODEL-FLOW-019-T02. `metrics`/`holdoutMetrics` are untyped Json columns,
   *  so every read through them is a narrowing — never NaN, never a string
   *  coerced into a number. */
  private num(bag: Record<string, unknown> | null, key: string): number | null {
    const v = bag?.[key];
    return typeof v === 'number' && Number.isFinite(v) ? v : null;
  }

  /**
   * MODEL-FLOW-019-T02. Every figure this run can honestly show, each
   * carrying what it is a figure OF. Stable order — the run's own
   * training-side source first (test split, or the fold estimate for a CV
   * run), holdout second — so a table's columns cannot reorder between
   * polls.
   *
   * A CV run contributes NO test-split entry: its `metrics` carry only
   * `cv_*` aggregates and no bare `rmse` (measured against every real CV
   * run in this system, MODEL-FLOW-019-T01 finding (g)), so a reader
   * looking for `rmse` on that source finds nothing to misread rather than
   * a fold mean wearing a measurement's name.
   */
  private sourcedMetricsFor(run: {
    metrics: unknown;
    holdoutMetrics: unknown;
    cvFoldsKey: string | null;
  }): SourcedMetrics[] {
    const metrics = (run.metrics ?? null) as Record<string, unknown> | null;
    const holdout = (run.holdoutMetrics ?? null) as Record<
      string,
      unknown
    > | null;
    const out: SourcedMetrics[] = [];

    if (run.cvFoldsKey) {
      const mean: MetricTriple = {
        r2: this.num(metrics, 'cv_r2_mean'),
        rmse: this.num(metrics, 'cv_rmse_mean'),
        mae: this.num(metrics, 'cv_mae_mean'),
      };
      if (mean.r2 !== null || mean.rmse !== null || mean.mae !== null) {
        out.push({
          source: 'cv-fold-estimate',
          nSplits: this.num(metrics, 'n_splits'),
          mean,
          std: {
            r2: this.num(metrics, 'cv_r2_std'),
            rmse: this.num(metrics, 'cv_rmse_std'),
            mae: this.num(metrics, 'cv_mae_std'),
          },
        });
      }
    } else if (metrics) {
      out.push({
        source: 'test-split',
        r2: this.num(metrics, 'r2'),
        rmse: this.num(metrics, 'rmse'),
        mae: this.num(metrics, 'mae'),
      });
    }

    if (holdout) {
      out.push({
        source: 'holdout',
        r2: this.num(holdout, 'r2'),
        rmse: this.num(holdout, 'rmse'),
        mae: this.num(holdout, 'mae'),
        // DS-LAKE-018-T05's requirement, carried WITH the value rather than
        // fetched beside it. Each independently nullable: a run scored
        // before these keys existed records the figure and not the counts,
        // which must read as "not recorded" rather than as zero dropped
        // rows (MODEL-FLOW-010-T06's honest-legacy-null pattern). The RATE
        // is deliberately not computed here — a rate needs a denominator
        // this row may not have, and inventing 0% is the failure that
        // pattern exists to prevent.
        rowCount: this.num(holdout, 'row_count'),
        droppedUnlabelled: this.num(holdout, 'dropped_unlabelled'),
        droppedBadFeatures: this.num(holdout, 'dropped_bad_features'),
      });
    }

    return out;
  }

  /**
   * MODEL-FLOW-019-T02. Why a SUCCEEDED run shows no holdout figure.
   * `datasetHasHoldout` is the dataset-level fact the run row cannot answer
   * — null means the lookup was skipped or soft-failed, which reads as
   * `not-recorded` rather than as a guess in either direction.
   */
  private holdoutAbsenceFor(
    run: {
      status: string;
      holdoutMetrics: unknown;
      cvFoldsKey: string | null;
      predictionsKey: string | null;
    } | null,
    datasetHasHoldout: boolean | null,
  ): HoldoutAbsence | null {
    if (!run || run.status !== 'SUCCEEDED') return null;
    if (run.holdoutMetrics) return null;
    if (datasetHasHoldout === false) return 'no-dataset-holdout';
    // MODEL-FLOW-019-T20. Was `run.cvFoldsKey && !run.predictionsKey` —
    // CV-only, because only a CV run could trigger scoring
    // (ModelRunScoreAuthorizedService.triggerScoringService). Now any
    // SUCCEEDED run can, so a CONFIRMED holdout-bearing dataset with no
    // figure yet is always actionable via that same trigger, never a bare
    // defect claim.
    if (datasetHasHoldout === true) return 'not-scored-yet';
    return 'not-recorded';
  }

  /**
   * MODEL-SERVE-004. A candidate job is owned by a ModelDraft (the wizard's
   * search/sweep) or by a Model (a retrain) — never both, never neither, by
   * the `ModelCandidateJob_owner_exactly_one` CHECK. Both owners launch the
   * SAME `ModelTrainingRun` through the SAME `buildRunData` validation; only
   * the row's owner column and the object-key root differ (`models/…` vs
   * `drafts/…`, resolved downstream by `resolveRunOwner`). Every caller in
   * this file goes through here rather than naming a launcher directly, so
   * the two owners cannot drift.
   */
  launchForJob(
    job: {
      id: string;
      modelDraftId: string | null;
      modelId: string | null;
      goldArtifactId: string;
      targetY: string;
      trainTestSplit: number | null;
      // MODEL-FLOW-029. Optional so a caller building its own job shape (the
      // retrain path) need not name it; a retrain job is never CV.
      nSplits?: number | null;
    },
    candidate: Candidate,
  ): Promise<LaunchedRun> {
    const dto = this.runDtoFor(job, candidate);
    if (job.modelId) {
      return this.runLaunch.launchModelRun(job.modelId, dto, job.id);
    }
    if (job.modelDraftId) {
      return this.runLaunch.launchDraftRun(job.modelDraftId, dto, job.id);
    }
    // Unreachable while the CHECK constraint holds — kept so a row that
    // somehow has neither owner fails loudly here instead of launching
    // nothing and leaving the job stranded RUNNING.
    throw new AppException({
      statusCode: 500,
      message: `Candidate job ${job.id} has neither a draft nor a model owner.`,
      type: 'ERROR',
    });
  }

  /**
   * MODEL-FLOW-038. PLS only: sklearn raises, rather than clamping, a
   * `n_components` above the feature count, and the trainer searches with
   * `error_score="raise"` — so one over-cap value would fail the whole search
   * after it had started. The curated path capped this through
   * `withFeatureCount`; a grid skips that, so the cap is applied to the grid
   * here, off the artifact's own feature count (never the request). A list left
   * with nothing is refused by name instead of silently replaced.
   */
  async capGridToFeatures(
    algorithm: string,
    goldArtifactId: string,
    grid: Record<string, Array<string | number | boolean | null>>,
  ): Promise<Record<string, Array<string | number | boolean | null>>> {
    const components = grid.n_components;
    if (algorithm !== 'pls' || !components) return grid;
    const { features } = await this.withFeatureCount(algorithm, goldArtifactId);
    if (!features) return grid;
    const kept = components.filter(
      (value) => typeof value === 'number' && value <= features,
    );
    if (kept.length === 0) {
      throw new AppException({
        statusCode: 400,
        message: `PLS cannot use more components than the ${features} feature column${features === 1 ? '' : 's'} this dataset has — lower n_components.`,
        type: 'ERROR',
      });
    }
    return { ...grid, n_components: kept };
  }

  /**
   * MODEL-FLOW-024. Adds the training artifact's feature count to a size, when
   * and only when the algorithm reads it — PLS, whose `n_components` cannot
   * exceed it. Read off the artifact ROW (`DatasetArtifact.featureCount`), one
   * indexed lookup with no object-store read, and skipped entirely for every
   * other algorithm. An artifact that is missing or reports zero features
   * leaves the size as it was: no cap is better than a wrong one.
   */
  async withFeatureCount(
    algorithm: string,
    goldArtifactId: string,
    size: DatasetSize = {},
  ): Promise<DatasetSize> {
    if (algorithm !== 'pls') return size;
    const artifact = await this.prisma.datasetArtifact.findUnique({
      where: { id: goldArtifactId },
      select: { featureCount: true },
    });
    return artifact && artifact.featureCount > 0
      ? { ...size, features: artifact.featureCount }
      : size;
  }

  /**
   * MODEL-FLOW-013 / MODEL-SERVE-004. A HYPERPARAMETER_SEARCH names ONE
   * starting candidate and relies on the curated `TUNING_GRID` shortlist for
   * the rest. Extracted from `createJob` so the retrain path
   * (`ModelRetrainAuthorizedService`) expands the incumbent's own
   * hyperparameters through the IDENTICAL grid rather than a second copy of
   * it — the grid stays declared in exactly one place, and so does the
   * refusal when an algorithm has no variants to try.
   *
   * MODEL-FLOW-024. `size` picks the grid's size tier; omitted (the retrain
   * path carries no figure) means the medium table that shipped before
   * sizing existed.
   */
  expandSearchCandidates(
    base: {
      algorithm: string;
      hyperparameters: Record<string, unknown>;
    },
    size?: DatasetSize,
    extraVariants: Array<Record<string, string | number | boolean | null>> = [],
  ): Array<{ algorithm: string; hyperparameters: Record<string, unknown> }> {
    // `Candidate.hyperparameters` is `Record<string, unknown>` at this
    // boundary, but `HyperparametersSchema` has already constrained every
    // value to a scalar — asserted ONCE here rather than at each call below.
    const baseHyperparameters = base.hyperparameters as Record<
      string,
      string | number | boolean | null
    >;
    const gridVariants = tuningCandidatesFor(
      base.algorithm,
      baseHyperparameters,
      size,
    );
    // MODEL-FLOW-026. The user's own rows are appended AFTER the curated
    // shortlist, never in place of it, and are filtered against both the base
    // and the grid so a hand-typed duplicate cannot buy a second identical
    // fit. The retrain path passes none, so its behaviour is unchanged.
    const variants = [
      ...gridVariants,
      ...distinctExtraVariants(
        base.algorithm,
        extraVariants,
        baseHyperparameters,
        gridVariants,
      ),
    ];
    if (variants.length === 0) {
      throw new AppException({
        statusCode: 400,
        message: `No distinct hyperparameter variants to try for ${base.algorithm} — nothing to search.`,
        type: 'ERROR',
      });
    }
    return [
      base,
      ...variants.map((hyperparameters) => ({
        algorithm: base.algorithm,
        hyperparameters,
      })),
    ];
  }

  private runDtoFor(
    job: {
      goldArtifactId: string;
      targetY: string;
      trainTestSplit: number | null;
      nSplits?: number | null;
    },
    candidate: Candidate,
  ): CreateTrainingRunDto {
    return {
      goldArtifactId: job.goldArtifactId,
      targetY: job.targetY,
      algorithm: candidate.algorithm as CreateTrainingRunDto['algorithm'],
      hyperparameters: candidate.hyperparameters,
      // MODEL-FLOW-029. Exactly one of the two, mirroring
      // CreateTrainingRunSchema's own refine: a CV search's candidates are
      // ordinary cv_expanding runs.
      ...(job.nSplits != null
        ? { nSplits: job.nSplits }
        : { trainTestSplit: job.trainTestSplit ?? undefined }),
    } as CreateTrainingRunDto;
  }

  /**
   * MODEL-FLOW-005-T01/T02/T03/T04. Creates the job row and launches its
   * FIRST candidate in the same request — mirrors `createDraftRunService`'s
   * own synchronous validate-then-spawn shape, so a job that comes back 201
   * really has started, the same guarantee a single run already gives.
   */
  async createJob(
    draftId: string,
    dto: CreateCandidateJobDto,
    userId: string,
    role: string,
  ) {
    await this.runLaunch.assertDraftWritable(draftId, userId, role);

    // A direct HYPERPARAMETER_SEARCH request (exactly 1 algorithm selected,
    // no sweep) names ONE candidate — its current hyperparameters — and
    // relies on THIS expansion into the curated TUNING_GRID shortlist,
    // reusing the exact same `tuningCandidatesFor` SWEEP_THEN_TUNE's phase 2
    // already calls (see `advanceJobForRun` below), so the grid stays
    // declared in exactly one place. `alreadyTried` is the base candidate's
    // own hyperparameters — the same "don't repeat what's already covered"
    // exclusion phase 2 relies on, applied here to the search's own starting
    // point instead of a sweep's winner.
    // MODEL-FLOW-024. The size figures the client carried (`sizedRowCount`:
    // Step 3's /split-stats `source_rows`, or the dataset's own row count
    // before Apply; `sizedDistinctLabelled`: /split-stats only), which
    // `createJob` records on the job row below. `sizedRowCount` alone picks
    // the grid's size tier; the distinct count is recorded, not read.
    // Accepted for that purpose only: they choose among fixed declared
    // variant lists and grant nothing the client cannot already do by sending
    // arbitrary hyperparameters.
    const expandsOneCandidate =
      dto.kind === 'HYPERPARAMETER_SEARCH' && dto.candidates.length === 1;
    // MODEL-FLOW-038. A grid search is ONE candidate, ONE run: the trainer
    // crosses `paramGrid` itself, so nothing is expanded here. The DTO already
    // refused a grid for anything but a single tabular HYPERPARAMETER_SEARCH.
    const requestedCandidates: Candidate[] = dto.paramGrid
      ? [
          {
            ...dto.candidates[0],
            paramGrid: await this.capGridToFeatures(
              dto.candidates[0].algorithm,
              dto.goldArtifactId,
              dto.paramGrid,
            ),
          },
        ]
      : expandsOneCandidate
        ? this.expandSearchCandidates(
            dto.candidates[0],
            await this.withFeatureCount(
              dto.candidates[0].algorithm,
              dto.goldArtifactId,
              {
                distinctLabelled: dto.sizedDistinctLabelled,
                rows: dto.sizedRowCount,
              },
            ),
            // MODEL-FLOW-026. Step 3's hand-added variant rows. The DTO already
            // refused them for any other `kind`, so this is the only place they
            // can enter a job.
            dto.extraVariants ?? [],
          )
        : dto.candidates;

    // Every candidate a client sends is phase 1 — `CandidateSchema` has no
    // `phase` field, so this is the ONLY place phase 1 is stamped.
    // `advanceJobForRun` stamps phase 2 itself when a SWEEP_THEN_TUNE job's
    // phase 1 exhausts.
    const phase1Candidates: Candidate[] = requestedCandidates.map((c) => ({
      ...c,
      phase: 1,
    }));

    // Cast in its OWN declaration, not inline inside `.create()`'s `data`
    // literal: an inline `as unknown as X` on one field of that literal was
    // observed to collapse Prisma's generic return-type inference for the
    // WHOLE call to `any` (silent under `tsc`, caught by
    // `@typescript-eslint/no-unsafe-*` at every later use of the result).
    // Not a schema mismatch: `Candidate.hyperparameters` is typed
    // `Record<string, unknown>` for READ-side flexibility (`job.candidates
    // as unknown as Candidate[]` elsewhere in this file), which Prisma's
    // recursive Json input type cannot verify structurally on write. Every
    // value in it already came from `HyperparametersSchema`
    // (string/number/boolean/null only).
    const candidatesJson =
      phase1Candidates as unknown as PrismaTypes.InputJsonValue;

    let job: PrismaModels.ModelCandidateJobModel;
    try {
      job = await this.prisma.modelCandidateJob.create({
        data: {
          modelDraftId: draftId,
          targetY: dto.targetY,
          goldArtifactId: dto.goldArtifactId,
          trainTestSplit: dto.trainTestSplit ?? null,
          // MODEL-FLOW-029. Null = not CV. The DTO already refused it for a
          // sweep and together with trainTestSplit.
          nSplits: dto.nSplits ?? null,
          // MODEL-FLOW-035. Absent = RMSE, the ranking every job had before.
          rankingMetric: dto.rankingMetric ?? 'rmse',
          // MODEL-FLOW-020-T04. Captured verbatim from what the client saw,
          // never recomputed — see this pair's own note on
          // CreateCandidateJobSchema for why the client is the one that has
          // them. `?? null` for both, and the schema's own refine has
          // already guaranteed they are both present or both absent, so
          // these two lines cannot produce a half-captured row.
          sizedRowCount: dto.sizedRowCount ?? null,
          sizedDistinctLabelled: dto.sizedDistinctLabelled ?? null,
          kind: dto.kind,
          candidates: candidatesJson,
          totalRuns: phase1Candidates.length,
          createdById: userId,
          status: 'QUEUED',
        },
      });
    } catch (err) {
      // The partial unique index (one QUEUED/RUNNING job per draft,
      // migration 20260825030923, recreated under its new name by
      // 20260827120000_model_flow_013_candidate_job) is the actual
      // guarantee — this only turns its generic P2002 into a message naming
      // the real constraint, same discipline MODEL-SERVE-001-T02's own note
      // gives for its single-PRODUCTION index. Unlike
      // dataset-draft.authorized.service.ts's recorded untranslated-P2002
      // precedent, this race is REACHABLE (a double-click on Start
      // Training/Find Best Model), not provably-unreachable-today.
      if (this.isUniqueViolation(err)) {
        throw new AppException({
          statusCode: 409,
          message: `Draft ${draftId} already has a candidate job in progress.`,
          type: 'ERROR',
        });
      }
      throw err;
    }

    try {
      const firstRun = await this.launchForJob(job, phase1Candidates[0]);
      const updated = await this.prisma.modelCandidateJob.update({
        where: { id: job.id },
        data: {
          status: 'RUNNING',
          currentRunId: firstRun.id,
          startedAt: new Date(),
        },
      });
      return {
        statusCode: 201,
        message: 'Candidate job created',
        type: 'SUCCESS' as const,
        data: updated,
      };
    } catch (err) {
      // The job row would otherwise be stranded QUEUED with no run and no
      // way to advance. Marking FAILED also frees the partial unique index
      // immediately, so a bad first candidate does not block the user from
      // starting over.
      const reason = `Could not launch the first run: ${(err as Error).message}`;
      await this.prisma.modelCandidateJob.update({
        where: { id: job.id },
        data: {
          status: 'FAILED',
          failureReason: reason,
          finishedAt: new Date(),
        },
      });
      void this.notifyRetrainTerminal(job.modelId, 'RETRAIN_FAILED', reason);
      throw err;
    }
  }

  /**
   * Advance (or fail) a job given one of its runs just reached a terminal
   * status. See this class's own doc comment for the two call sites and why
   * calling this twice for the same run is safe.
   *
   * MODEL-FLOW-013-T11. For a SWEEP_THEN_TUNE job, exhausting the CURRENTLY
   * KNOWN candidates does not always mean the job is done: the first time
   * that happens (no candidate carries `phase: 2` yet), this appends a
   * phase-2 group — tuning variants of the phase-1 winner, from
   * `tuningCandidatesFor` — to the SAME `candidates` array and launches the
   * first one, inside the SAME compare-and-swap `updateMany` the two
   * existing branches already use. A job whose winner's algorithm has no
   * grid entry (should not happen — every algorithm `createJob` can accept
   * has one) falls through to the ordinary completion branch below, same as
   * a job whose phase-2 group is already present.
   */
  async advanceJobForRun(runId: string, jobId: string): Promise<void> {
    const [job, run] = await Promise.all([
      this.prisma.modelCandidateJob.findUnique({ where: { id: jobId } }),
      this.prisma.modelTrainingRun.findUnique({ where: { id: runId } }),
    ]);
    // Defensive only — the FK guarantees both exist once candidateJobId is
    // set on a real run.
    if (!job || !run) return;
    // Already advanced past this run (a concurrent caller won the race), or
    // the job already reached a terminal status.
    if (job.currentRunId !== runId) return;
    if (job.status !== 'QUEUED' && job.status !== 'RUNNING') return;

    if (run.status === 'FAILED' || run.status === 'CANCELED') {
      // MVP semantics: any candidate failure fails the WHOLE job. A
      // partial-tolerance mode (skip this candidate, try the next) is real
      // future scope, not built here — this ledger's own precedent is to
      // record a deferral rather than build speculative flexibility nobody
      // asked for.
      const reason =
        `Candidate ${job.completedRuns + 1} of ${job.totalRuns} ` +
        `${run.status.toLowerCase()}${run.failureReason ? `: ${run.failureReason}` : '.'}`;
      await this.prisma.modelCandidateJob.updateMany({
        where: {
          id: jobId,
          currentRunId: runId,
          status: { in: ['QUEUED', 'RUNNING'] },
        },
        data: {
          status: 'FAILED',
          failureReason: reason,
          finishedAt: new Date(),
        },
      });
      void this.notifyRetrainTerminal(job.modelId, 'RETRAIN_FAILED', reason);
      return;
    }

    if (run.status !== 'SUCCEEDED') return; // still QUEUED/RUNNING — nothing to do yet.

    const isCvJob = job.nSplits != null;
    const rmse = this.extractRmse(run.metrics, isCvJob);
    // MODEL-FLOW-035. The score bestRunId is chosen by. For RMSE it is the
    // figure already kept on the row (`bestRmse`); for any other metric the
    // job keeps no running score, so the incumbent winner's own metrics are
    // read. Runs of one job finish one at a time, so the incumbent cannot
    // change under this read.
    const score =
      job.rankingMetric === 'rmse'
        ? rmse
        : this.extractScore(run.metrics, job.rankingMetric, isCvJob);
    let incumbentScore: number | null = job.bestRmse;
    if (job.rankingMetric !== 'rmse') {
      const incumbent = job.bestRunId
        ? await this.prisma.modelTrainingRun.findUnique({
            where: { id: job.bestRunId },
            select: { metrics: true },
          })
        : null;
      incumbentScore = this.extractScore(
        incumbent?.metrics,
        job.rankingMetric,
        isCvJob,
      );
    }
    const completedRuns = job.completedRuns + 1;
    // rmse, never r2: always present and well-behaved even for a degenerate
    // fit — an observed real run scored r2 = -1,110,858 while rmse stayed a
    // sane, comparable number (see MODEL-FLOW-004's own findings). Sound
    // across a varying-algorithm sweep too — MODEL-FLOW-013-T03's own note:
    // comparing RMSE across algorithms on one artifact/target/split is
    // exactly what makes them comparable at all.
    const isBetter =
      score !== null && (incumbentScore === null || score < incumbentScore);
    const candidates = job.candidates as unknown as Candidate[];

    if (completedRuns < candidates.length) {
      let nextRun: LaunchedRun;
      try {
        nextRun = await this.launchForJob(job, candidates[completedRuns]);
      } catch (err) {
        this.log.error(
          `candidate job ${job.id}: could not launch candidate ${completedRuns + 1} of ${candidates.length}`,
          err,
        );
        const reason = `Could not launch candidate ${completedRuns + 1} of ${candidates.length}: ${(err as Error).message}`;
        await this.prisma.modelCandidateJob.updateMany({
          where: {
            id: jobId,
            currentRunId: runId,
            status: { in: ['QUEUED', 'RUNNING'] },
          },
          data: {
            status: 'FAILED',
            failureReason: reason,
            finishedAt: new Date(),
            completedRuns,
            ...(isBetter ? { bestRunId: run.id, bestRmse: rmse } : {}),
          },
        });
        void this.notifyRetrainTerminal(job.modelId, 'RETRAIN_FAILED', reason);
        return;
      }
      await this.prisma.modelCandidateJob.updateMany({
        where: {
          id: jobId,
          currentRunId: runId,
          status: { in: ['QUEUED', 'RUNNING'] },
        },
        data: {
          status: 'RUNNING',
          completedRuns,
          currentRunId: nextRun.id,
          ...(isBetter ? { bestRunId: run.id, bestRmse: rmse } : {}),
        },
      });
      return;
    }

    const finalBestRunId = isBetter ? run.id : job.bestRunId;
    const finalBestRmse = isBetter ? rmse : job.bestRmse;

    // MODEL-FLOW-013-T11. `!candidates.some(phase 2)` is the append-once
    // guard: once phase 2 exists, later calls for a PHASE-2 run's own
    // completion fall straight through to ordinary completion below,
    // exactly like an ALGORITHM_SWEEP job always has.
    if (
      job.kind === 'SWEEP_THEN_TUNE' &&
      finalBestRunId &&
      !candidates.some((c) => c.phase === 2)
    ) {
      const winnerRun =
        finalBestRunId === run.id
          ? run
          : await this.prisma.modelTrainingRun.findUnique({
              where: { id: finalBestRunId },
            });

      // MODEL-FLOW-024. The size figures are read off the job row `createJob`
      // filled — no artifact read here, which is why they are stored. The
      // feature count (PLS only) comes off the artifact ROW, not its bytes.
      const tuneSize = winnerRun
        ? await this.withFeatureCount(winnerRun.algorithm, job.goldArtifactId, {
            distinctLabelled: job.sizedDistinctLabelled,
            rows: job.sizedRowCount,
          })
        : undefined;
      const tuneVariants = winnerRun
        ? tuningCandidatesFor(
            winnerRun.algorithm,
            (winnerRun.hyperparameters ?? {}) as Record<
              string,
              string | number | boolean | null
            >,
            tuneSize,
          )
        : [];

      if (winnerRun && tuneVariants.length > 0) {
        const phase2Candidates: Candidate[] = tuneVariants.map((hp) => ({
          algorithm: winnerRun.algorithm,
          hyperparameters: hp,
          phase: 2,
        }));
        const appendedCandidates = [...candidates, ...phase2Candidates];

        let tuneRun: LaunchedRun;
        try {
          tuneRun = await this.launchForJob(job, phase2Candidates[0]);
        } catch (err) {
          this.log.error(
            `candidate job ${job.id}: could not launch tuning candidate 1 of ${phase2Candidates.length}`,
            err,
          );
          await this.prisma.modelCandidateJob.updateMany({
            where: {
              id: jobId,
              currentRunId: runId,
              status: { in: ['QUEUED', 'RUNNING'] },
            },
            data: {
              status: 'FAILED',
              failureReason: `Could not launch tuning candidate 1 of ${phase2Candidates.length}: ${(err as Error).message}`,
              finishedAt: new Date(),
              completedRuns,
              bestRunId: finalBestRunId,
              bestRmse: finalBestRmse,
            },
          });
          void this.notifyRetrainTerminal(
            job.modelId,
            'RETRAIN_FAILED',
            `Could not launch tuning candidate 1 of ${phase2Candidates.length}: ${(err as Error).message}`,
          );
          return;
        }

        // Same reason `candidatesJson` above is its own declaration, not an
        // inline cast in the `data` literal.
        const appendedCandidatesJson =
          appendedCandidates as unknown as PrismaTypes.InputJsonValue;
        await this.prisma.modelCandidateJob.updateMany({
          where: {
            id: jobId,
            currentRunId: runId,
            status: { in: ['QUEUED', 'RUNNING'] },
          },
          data: {
            status: 'RUNNING',
            candidates: appendedCandidatesJson,
            totalRuns: appendedCandidates.length,
            completedRuns,
            currentRunId: tuneRun.id,
            bestRunId: finalBestRunId,
            bestRmse: finalBestRmse,
          },
        });
        return;
      }
    }

    // MODEL-SERVE-004. A MODEL-owned job (a retrain) completes by minting a
    // STAGING ModelVersion from its winner — see `completeModelOwnedJob` for
    // why that cannot be a second statement after the compare-and-swap.
    if (job.modelId) {
      await this.completeModelOwnedJob(
        {
          id: jobId,
          modelId: job.modelId,
          retrainStrategy: job.retrainStrategy,
        },
        { runId, completedRuns, finalBestRunId, finalBestRmse },
      );
      return;
    }

    // Job complete.
    const result = await this.prisma.modelCandidateJob.updateMany({
      where: {
        id: jobId,
        currentRunId: runId,
        status: { in: ['QUEUED', 'RUNNING'] },
      },
      data: {
        status: 'SUCCEEDED',
        completedRuns,
        bestRunId: finalBestRunId,
        bestRmse: finalBestRmse,
        finishedAt: new Date(),
      },
    });
    // MODEL-FLOW-019-T39. The draft-owned branch only. A model-owned job
    // (a retrain) returns above, and its winner is scored by its own
    // version-minting path — adding a second trigger here would score it
    // twice.
    if (result.count > 0) this.autoScoreJobRuns(jobId);
    if (result.count > 0 && finalBestRunId && job.modelDraftId) {
      // Point the draft at the metric's winner — the SAME single writer of
      // ModelDraft.currentRunId this branch has always been (MODEL-FLOW-013
      // -T08 does not add a second one: a later user selection writes
      // ModelCandidateJob.selectedRunId instead, resolved by callers as
      // `selectedRunId ?? bestRunId`, never by writing currentRunId again).
      await this.prisma.modelDraft.update({
        where: { id: job.modelDraftId },
        data: { currentRunId: finalBestRunId, status: 'TRAINED' },
      });
    }
  }

  /**
   * MODEL-SERVE-004-T04. The retrain counterpart of the draft branch above:
   * where a draft-owned job points its draft at the winner, a model-owned
   * job mints a new ModelVersion at STAGING from it — and promotes nothing.
   * No PRODUCTION pointer is read or written anywhere in this method; that
   * is the whole feature (V01).
   *
   * The compare-and-swap and the version create are ONE interactive
   * transaction, unlike the draft branch's two statements. The draft branch
   * can tolerate a crash between them (the draft simply is not flipped to
   * TRAINED, and the next read re-derives from the job); a retrain cannot —
   * `getJobService` only reconciles a job that is still QUEUED/RUNNING, so a
   * job left SUCCEEDED with `resultVersionId: null` would have lost its only
   * deliverable with nothing left to repair it.
   *
   * The manifest read (`getRunManifest`, an HTTP call to the Python service)
   * happens BEFORE the transaction opens — Save Model's own ordering, and the
   * reason is the same: a transaction must never be held open across a
   * network call to another service.
   *
   * Re-entrancy: `ModelVersion.sourceRunId` is `@unique`, so the winner can
   * back at most one version, ever. This checks for that row inside the
   * transaction and adopts it rather than racing the constraint — a retry
   * after a partially-observed completion links the existing version instead
   * of failing with a P2002 the caller cannot act on.
   */
  private async completeModelOwnedJob(
    job: { id: string; modelId: string; retrainStrategy: string | null },
    outcome: {
      runId: string;
      completedRuns: number;
      finalBestRunId: string | null;
      finalBestRmse: number | null;
    },
  ): Promise<void> {
    const { runId, completedRuns, finalBestRunId, finalBestRmse } = outcome;
    const terminal = {
      completedRuns,
      bestRunId: finalBestRunId,
      bestRmse: finalBestRmse,
      finishedAt: new Date(),
    };
    const swapWhere: PrismaTypes.ModelCandidateJobWhereInput = {
      id: job.id,
      currentRunId: runId,
      status: { in: ['QUEUED', 'RUNNING'] },
    };

    const winner = finalBestRunId
      ? await this.prisma.modelTrainingRun.findUnique({
          where: { id: finalBestRunId },
        })
      : null;

    // Every candidate ran and none produced a usable artifact. Recorded as a
    // FAILED job naming why, never as a SUCCEEDED job with no version — the
    // caller polling this job must be able to tell "your retrain produced
    // nothing" from "your retrain produced version N".
    if (!winner || !winner.modelKey) {
      const reason = winner
        ? `Winning run ${winner.id} recorded no model artifact; nothing to version.`
        : 'No candidate produced a usable result; nothing to version.';
      await this.prisma.modelCandidateJob.updateMany({
        where: swapWhere,
        data: { ...terminal, status: 'FAILED', failureReason: reason },
      });
      void this.notifyRetrainTerminal(job.modelId, 'RETRAIN_FAILED', reason);
      return;
    }

    // Best-effort, exactly as Save Model treats it: a run trained before the
    // manifest carried these fields has no honest value to fill in, and that
    // must not block the version.
    let frameworkVersions: Record<string, string> | null = null;
    let modelChecksum: string | null = null;
    if (winner.manifestKey) {
      try {
        const manifest = await getRunManifest(winner.manifestKey);
        frameworkVersions = manifest.framework_versions;
        modelChecksum = manifest.model_sha256 ?? null;
      } catch {
        frameworkVersions = null;
        modelChecksum = null;
      }
    }
    const modelObjectKey = winner.modelKey;

    // MODEL-SERVE-022-T03. Set inside the transaction (only on the branch
    // that actually mints/adopts a version), read after it commits — the
    // notification itself stays OUTSIDE this transaction (best-effort,
    // D04), so it must not depend on anything the transaction rolled back.
    let notifyVersionNumber: number | undefined;

    await this.prisma.$transaction(async (tx) => {
      const swapped = await tx.modelCandidateJob.updateMany({
        where: swapWhere,
        data: { ...terminal, status: 'SUCCEEDED' },
      });
      // Lost the race to a concurrent caller — it is minting (or has minted)
      // the version. Do nothing, exactly as every other branch does.
      if (swapped.count === 0) return;

      const existing = await tx.modelVersion.findUnique({
        where: { sourceRunId: winner.id },
        select: { id: true, version: true },
      });
      const versionId =
        existing?.id ??
        (
          await (async () => {
            const versionNumber = await nextModelVersionNumber(tx, job.modelId);
            notifyVersionNumber = versionNumber;
            return tx.modelVersion.create({
              data: {
                ...buildModelVersionData({
                  modelId: job.modelId,
                  version: versionNumber,
                  run: winner,
                  modelObjectKey,
                  modelChecksum,
                  frameworkVersions,
                }),
                // MODEL-SERVE-015-T05. Copied off the winning candidate's
                // job, not re-derived — null for every plain (014) retrain
                // and for Save Model (buildModelVersionData's other caller,
                // which never touches this field).
                retrainStrategy: job.retrainStrategy,
              },
              select: { id: true },
            });
          })()
        ).id;
      notifyVersionNumber ??= existing?.version;

      await tx.modelCandidateJob.update({
        where: { id: job.id },
        data: { resultVersionId: versionId },
      });
    });

    if (notifyVersionNumber !== undefined) {
      void this.notifyRetrainTerminal(
        job.modelId,
        'RETRAIN_SUCCEEDED',
        `Retrain succeeded from run ${winner.id}.`,
        notifyVersionNumber,
      );
    }
  }

  /**
   * MODEL-FLOW-005-T06/V01/V04, widened by MODEL-FLOW-013-T06. Reconciles
   * before returning — a job whose fast-path nudge from `complete()` was
   * lost (process restart between the run's DB write and the nudge;
   * MODEL-FLOW-011-T04 tracks the identical gap for a single run) still
   * shows live truth on read, not a stale write. The response now also
   * shapes each candidate against its run (or `PENDING` if not yet
   * launched) — Model Selection (Step 4) needs every candidate's own
   * outcome, not just the job's aggregate state, and every value here is
   * resolved off the job/run rows, never the request, the same discipline
   * `getDraftRunPredictionsService` already applies.
   */
  async getJobService(
    draftId: string,
    jobId: string,
    userId: string,
    role: string,
  ) {
    await this.runLaunch.assertDraftReadable(draftId, userId, role);
    const found = await this.prisma.modelCandidateJob.findFirst({
      where: { id: jobId, modelDraftId: draftId },
    });
    if (!found) throw new NotFoundException('Candidate job not found');

    const { job, candidates } = await this.reconcileAndShape(found);
    return {
      statusCode: 200,
      message: 'Candidate job fetched',
      type: 'SUCCESS' as const,
      data: { ...job, candidates },
    };
  }

  /**
   * MODEL-SERVE-004. The reconcile-on-read + per-candidate table, split out
   * of `getJobService` so the retrain read
   * (`ModelRetrainAuthorizedService.getRetrainJobService`) shows the same
   * truth through the same code. ACCESS IS THE CALLER'S JOB — this method
   * takes a job row that has already been fetched under an authorization
   * check, and never performs one itself (the two owners authorize
   * differently: a draft by workspace membership on the draft, a Model by
   * editor access on the Model).
   */
  async reconcileAndShape(fetched: PrismaModels.ModelCandidateJobModel) {
    let job = fetched;
    if (
      (job.status === 'QUEUED' || job.status === 'RUNNING') &&
      job.currentRunId
    ) {
      const currentRun = await this.prisma.modelTrainingRun.findUnique({
        where: { id: job.currentRunId },
        select: { status: true },
      });
      if (
        currentRun &&
        (currentRun.status === 'SUCCEEDED' ||
          currentRun.status === 'FAILED' ||
          currentRun.status === 'CANCELED')
      ) {
        await this.advanceJobForRun(job.currentRunId, job.id);
        job = await this.prisma.modelCandidateJob.findUniqueOrThrow({
          where: { id: job.id },
        });
      }
    }

    const runs = await this.prisma.modelTrainingRun.findMany({
      where: { candidateJobId: job.id },
      orderBy: { createdAt: 'asc' },
    });
    const declared = job.candidates as unknown as Candidate[];
    // One run of a job is in flight at a time, so one count covers it.
    const queuedRun = runs.find((r) => r.status === 'QUEUED');
    const queuedAhead = queuedRun
      ? await this.runLaunch.queuedRunsAhead(queuedRun.createdAt)
      : null;

    // MODEL-FLOW-019-T02. The dataset-level half of "why is there no holdout
    // figure" — a run row cannot tell "this dataset never had a holdout"
    // (the common case, not an error) from "it has one and this run still
    // carries no number" (a run older than the 2026-09-01 replay fix, or a
    // failed replay — a real defect that must not render as a blank).
    //
    // ONE lookup for the whole job, not one per candidate: every candidate
    // of a job shares `goldArtifactId` by construction (MODEL-FLOW-013-T03
    // put it on the job root), and it is skipped entirely unless some
    // SUCCEEDED candidate actually lacks a figure to explain. Soft-fails to
    // null — the same discipline as the loss-history read below, since this
    // endpoint's job is the job's status and metrics first.
    let datasetHasHoldout: boolean | null = null;
    if (runs.some((r) => r.status === 'SUCCEEDED' && !r.holdoutMetrics)) {
      try {
        datasetHasHoldout =
          (await findHoldoutArtifact(this.prisma, job.goldArtifactId)) !== null;
      } catch (err) {
        this.log.error(
          `candidate job ${job.id}: could not resolve dataset holdout for ${job.goldArtifactId}`,
          err,
        );
      }
    }
    // Launch order is array order — one candidate in flight or launched at a
    // time — so index alignment holds; still matched by position rather
    // than assumed by count in case a candidate never got a run (a launch
    // failure fails the whole job before advancing the index further).
    //
    // MODEL-FLOW-013-T07. A candidate's own lossHistoryKey is only a
    // pointer — the CLIENT's chart needs the actual series, so this reads
    // it here, once per candidate that has one, in parallel. A read
    // failure is soft: it logs and falls back to null rather than failing
    // the whole job fetch over one candidate's chart data (this endpoint's
    // job is the job's status and metrics first, a chart second).
    const candidates = await Promise.all(
      declared.map(async (candidate, i) => {
        const run = runs[i] ?? null;
        const metrics = (run?.metrics ?? null) as Record<
          string,
          unknown
        > | null;

        let lossHistory: {
          algorithm: string;
          metric: string;
          series: Record<string, number[]>;
        } | null = null;
        if (run?.lossHistoryKey) {
          try {
            // MODEL-SERVE-004. The STORED key, not one rebuilt from the
            // draft id: `complete()` wrote it through `buildRunKey(owner,…)`,
            // so it is already correct for either owner. Rebuilding it as
            // `draftRunKey(job.modelDraftId, …)` — what this line used to do
            // — yields `drafts/null/runs/…` for a model-owned (retrain) job,
            // which soft-fails to null and silently shows no loss history at
            // all. Same "read the pinned key, never re-derive it" discipline
            // MODEL-SERVE-000-T03 established for featureSpecKey.
            lossHistory = await getRunLossHistory(run.lossHistoryKey);
          } catch (err) {
            this.log.error(
              `candidate job ${job.id}: could not read loss history for run ${run.id}`,
              err,
            );
          }
        }

        // MODEL-FLOW-038. A grid job's one candidate declares the BASE setting;
        // the run it produced carries the winning combination (`complete()`
        // overwrote it), which is what the card must show.
        const isGridCandidate = Boolean(candidate.paramGrid);
        const gridSearch = run
          ? await readGridSearch(
              run,
              isGridCandidate ? [candidate] : null,
              this.log,
            )
          : null;

        return {
          runId: run?.id ?? null,
          algorithm: candidate.algorithm,
          hyperparameters:
            isGridCandidate && run?.status === 'SUCCEEDED'
              ? run.hyperparameters
              : candidate.hyperparameters,
          paramGrid: candidate.paramGrid ?? null,
          gridSearch,
          // MODEL-FLOW-013-T11. Absent on a row written before phase
          // existed — every reader treats that as phase 1.
          phase: candidate.phase ?? 1,
          status: run?.status ?? ('PENDING' as const),
          failureReason: run?.failureReason ?? null,
          metrics: metrics
            ? {
                r2: metrics.r2 ?? null,
                rmse: metrics.rmse ?? null,
                mae: metrics.mae ?? null,
              }
            : null,
          trainMetrics: metrics
            ? {
                r2: metrics.train_r2 ?? null,
                rmse: metrics.train_rmse ?? null,
                mae: metrics.train_mae ?? null,
              }
            : null,
          lossHistoryKey: run?.lossHistoryKey ?? null,
          lossHistory,
          // MODEL-FLOW-017-T03. Pointers only, same "key on the response,
          // read the object separately" shape `lossHistoryKey` already
          // uses — the client resolves its OWN batch of runIds from
          // `predictionsKey !== null` and fetches every series in one call
          // (GET .../runs/predictions/batch), rather than this endpoint
          // reading N predictions.parquet objects inline the way it does
          // for loss history (a chart's full series is much larger than a
          // loss curve's few hundred floats — not a read worth doing here
          // on every job poll). `cvFoldsKey`/`scoringContainerId` travel
          // alongside so the client can tell a CV candidate's scored
          // predictionsKey (a holdout) from a non-CV candidate's (a test
          // split) — see MODEL-FLOW-016 AC5's 2026-09-04 amendment.
          predictionsKey: run?.predictionsKey ?? null,
          cvFoldsKey: run?.cvFoldsKey ?? null,
          // MODEL-FLOW-019-T20 follow-up. A non-CV candidate's own scored
          // holdout series — see `ModelTrainingRun.holdoutPredictionsKey`'s
          // own doc comment (schema.prisma) for why this is a separate
          // column from `predictionsKey` rather than a second meaning for
          // it. Read straight off `run` — no `select` narrows this query
          // (`reconcileAndShape`'s `findMany` above), so every scalar
          // column, this one included, is already on the row.
          holdoutPredictionsKey: run?.holdoutPredictionsKey ?? null,
          scoringContainerId: run?.scoringContainerId ?? null,
          scoringQueuedAt: run?.scoringQueuedAt ?? null,
          queuedAhead: run?.status === 'QUEUED' ? queuedAhead : null,
          // MODEL-FLOW-019-T02. The same numbers as `metrics`/`trainMetrics`
          // above can never be, because each entry here carries the SOURCE
          // it is a figure of — and the holdout entry carries the counts
          // its own missing rate is computed from. `metrics`/`trainMetrics`
          // stay for MODEL-FLOW-013-T07's charts and -017's shipped cards.
          sourcedMetrics: run ? this.sourcedMetricsFor(run) : [],
          holdoutAbsence: this.holdoutAbsenceFor(run, datasetHasHoldout),
        };
      }),
    );

    return { job, candidates };
  }

  /**
   * Stop a draft's in-flight job and kill its running container.
   *
   * ORDER IS THE POINT. The job is marked CANCELED first, by compare-and-swap
   * on QUEUED/RUNNING: `advanceJobForRun` returns early for a terminal job, so
   * once this lands no further candidate can be launched when the killed run
   * reports. Only then is the CURRENT run (re-read after the swap, in case a
   * candidate was launched between the first read and it) canceled, which
   * kills its container and closes its token — a killed container that
   * survives long enough to POST /complete cannot overwrite the outcome.
   *
   * Candidates that already SUCCEEDED stay as runs; a later job is started
   * fresh (the partial unique index on QUEUED/RUNNING frees with this swap).
   * Nothing here creates, changes or deletes a Model: Save Model stays the
   * only final commit. Draft-owned jobs only — a retrain job is model-scoped.
   * Calling it on a terminal job is a no-op that says so.
   */
  async cancelJobService(
    draftId: string,
    jobId: string,
    userId: string,
    role: string,
  ) {
    await this.runLaunch.assertDraftWritable(draftId, userId, role);
    const job = await this.prisma.modelCandidateJob.findFirst({
      where: { id: jobId, modelDraftId: draftId },
    });
    if (!job) throw new NotFoundException('Candidate job not found');

    const { canceled, job: current } = await this.cancelInFlightJob(
      job,
      (runId) =>
        this.runLaunch.cancelDraftRunService(draftId, runId, userId, role),
    );
    return {
      statusCode: 200,
      message: canceled
        ? 'Job canceled'
        : `Job already ${current.status.toLowerCase()}`,
      type: 'SUCCESS' as const,
      data: current,
    };
  }

  /**
   * The same cancel for a MODEL-owned job — a retrain. The caller has already
   * checked the user may edit the model (`ModelRetrainAuthorizedService`); the
   * run is stopped through the model-scoped twin of the draft route, which
   * applies its own workspace check as well. No version is staged by a
   * canceled retrain (that happens only on success) and the current
   * PRODUCTION version is untouched.
   */
  async cancelModelJobService(
    modelId: string,
    jobId: string,
    userId: string,
    role: string,
  ) {
    const job = await this.prisma.modelCandidateJob.findFirst({
      where: { id: jobId, modelId },
    });
    if (!job) throw new NotFoundException('Retrain job not found');
    return this.cancelInFlightJob(job, (runId) =>
      this.runLaunch.cancelRunService(modelId, runId, userId, role),
    );
  }

  /**
   * The shared core. Marks the job CANCELED first by compare-and-swap on
   * QUEUED/RUNNING, then kills the current run (re-read after the swap). A
   * terminal job, or one that finished while we were deciding, is returned as
   * it is with `canceled: false` and nothing killed.
   */
  private async cancelInFlightJob(
    job: PrismaModels.ModelCandidateJobModel,
    killRun: (runId: string) => Promise<unknown>,
  ): Promise<{
    canceled: boolean;
    job: PrismaModels.ModelCandidateJobModel;
  }> {
    if (job.status !== 'QUEUED' && job.status !== 'RUNNING') {
      return { canceled: false, job };
    }
    const { count } = await this.prisma.modelCandidateJob.updateMany({
      where: { id: job.id, status: { in: ['QUEUED', 'RUNNING'] } },
      data: {
        status: 'CANCELED',
        failureReason: 'Canceled by user.',
        finishedAt: new Date(),
      },
    });
    const current = await this.prisma.modelCandidateJob.findUniqueOrThrow({
      where: { id: job.id },
    });
    if (count === 1 && current.currentRunId)
      await killRun(current.currentRunId);
    return { canceled: count === 1, job: current };
  }

  /**
   * MODEL-FLOW-005-T08. Only a FAILED job can be retried, and only by
   * relaunching the SAME candidate that failed — `completedRuns` was
   * deliberately NOT incremented on failure (see `advanceJobForRun`), so
   * `candidates[completedRuns]` is exactly that candidate. Retry does not
   * know or care WHY it failed — a bad hyperparameter value, an
   * incompatible algorithm, and a transient container spawn failure all
   * look identical here, all get one more attempt at the operator's
   * request.
   *
   * NOT covered: a job stuck RUNNING because its current run itself is
   * orphaned (a nest --watch restart killed the in-memory container
   * tracker mid-flight — MODEL-FLOW-003-V01's own observed incident). This
   * retry path only fires on FAILED; recovering a genuinely stuck RUNNING
   * run needs the same boot-reconciliation MODEL-FLOW-011-T04 already
   * tracks, not a second copy of it here.
   */
  async retryJobService(
    draftId: string,
    jobId: string,
    userId: string,
    role: string,
  ) {
    await this.runLaunch.assertDraftWritable(draftId, userId, role);
    const job = await this.prisma.modelCandidateJob.findFirst({
      where: { id: jobId, modelDraftId: draftId },
    });
    if (!job) throw new NotFoundException('Candidate job not found');
    if (job.status !== 'FAILED') {
      throw new AppException({
        statusCode: 400,
        message: `Job is ${job.status}, not FAILED — nothing to retry.`,
        type: 'ERROR',
      });
    }

    const candidates = job.candidates as unknown as Candidate[];
    const retryIndex = job.completedRuns;
    if (retryIndex >= candidates.length) {
      throw new AppException({
        statusCode: 400,
        message: 'No candidate left to retry.',
        type: 'ERROR',
      });
    }

    let newRun: LaunchedRun;
    try {
      newRun = await this.runLaunch.launchDraftRun(
        draftId,
        this.runDtoFor(job, candidates[retryIndex]),
        job.id,
      );
    } catch (err) {
      if (this.isUniqueViolation(err)) {
        throw new AppException({
          statusCode: 409,
          message: `Draft ${draftId} already has a candidate job in progress.`,
          type: 'ERROR',
        });
      }
      throw err;
    }

    const updated = await this.prisma.modelCandidateJob.update({
      where: { id: job.id },
      data: {
        status: 'RUNNING',
        currentRunId: newRun.id,
        failureReason: null,
        finishedAt: null,
      },
    });
    return {
      statusCode: 200,
      message: 'Candidate job retried',
      type: 'SUCCESS' as const,
      data: updated,
    };
  }

  /**
   * MODEL-FLOW-013-T08. Writes ONLY `selectedRunId` — never
   * `ModelDraft.currentRunId`, which keeps its single existing writer
   * (`advanceJobForRun`'s completion branch, above). Refuses while the job
   * is not terminal (a mid-sweep selection has no coherent meaning — the
   * candidate list is still growing) and refuses a `runId` that is not one
   * of this job's own SUCCEEDED runs, so a selection can never point
   * Evaluation/Save-Model-adoption at a run from a different job or draft.
   */
  async selectCandidateService(
    draftId: string,
    jobId: string,
    dto: SelectCandidateDto,
    userId: string,
    role: string,
  ) {
    await this.runLaunch.assertDraftWritable(draftId, userId, role);
    const job = await this.prisma.modelCandidateJob.findFirst({
      where: { id: jobId, modelDraftId: draftId },
    });
    if (!job) throw new NotFoundException('Candidate job not found');
    if (job.status !== 'SUCCEEDED' && job.status !== 'FAILED') {
      throw new AppException({
        statusCode: 400,
        message: `Job is ${job.status}, not terminal — selection is only meaningful once every candidate has a result.`,
        type: 'ERROR',
      });
    }

    const run = await this.prisma.modelTrainingRun.findFirst({
      where: { id: dto.runId, candidateJobId: jobId },
      select: { status: true },
    });
    if (!run) {
      throw new AppException({
        statusCode: 400,
        message: `${dto.runId} is not a candidate of this job.`,
        type: 'ERROR',
      });
    }
    if (run.status !== 'SUCCEEDED') {
      throw new AppException({
        statusCode: 400,
        message: `${dto.runId} is ${run.status}, not SUCCEEDED — cannot be selected.`,
        type: 'ERROR',
      });
    }

    // MODEL-FLOW-018-T02. A job-level selection is a NEWER, more specific
    // choice than any standalone one — `ModelDraft.selectedRunId` is
    // cleared in the same transaction so `resolveActiveRunId`'s source 1
    // can never shadow this one. The `job2.modelDraftId` check is DEFENSIVE
    // rather than reachable today: the lookup above already filters on
    // `modelDraftId: draftId`, a real (non-null) route param, so `job2` is
    // always draft-owned here — a retrain (MODEL-SERVE-004) job can never
    // be found by this query and never reaches this line. Kept in case a
    // future caller changes that lookup.
    const updated = await this.prisma.$transaction(async (tx) => {
      const job2 = await tx.modelCandidateJob.update({
        where: { id: jobId },
        data: { selectedRunId: dto.runId },
      });
      if (job2.modelDraftId) {
        await tx.modelDraft.update({
          where: { id: job2.modelDraftId },
          data: { selectedRunId: null },
        });
      }
      return job2;
    });
    return {
      statusCode: 200,
      message: 'Candidate selected',
      type: 'SUCCESS' as const,
      data: updated,
    };
  }
}
