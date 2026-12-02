// model/authorized/model-run.service.ts
import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { randomInt } from 'node:crypto';
import { mintRunToken } from '@/lib/mint-run-token';
import { readGridSearch } from '@/lib/grid-search-results';
import { gridOfJob } from '@/lib/tuning-grid';
import { findHoldoutArtifact } from '@/lib/holdout-artifact';
import {
  predictionKeyFor,
  type PredictionPopulation,
} from '@/lib/run-prediction-source';
import { PrismaService } from '@softsensor/prisma';
import {
  CreateTrainingRunDto,
  type ModelRunPredictionPopulation,
} from './dto/model-run.authorized.dto';
import {
  fetchArtifactMetadata,
  getRunCvFolds,
  getRunFeatureImportance,
  getRunPermutationImportance,
  runCvGap,
  runPredictions,
  runPredictionsBatch,
} from '@/lib/python-preprocess-client';
import { buildRunKey } from '@/lib/model-run-owner';
import { postToPython, PYTHON_TIMEOUT } from '@/lib/python-client';
import { PythonSplitStatsSchema } from '../../dataset-version/authorized/dto/dataset-version.authorized.dto';
import { AppException } from '@softsensor/common';
import { ContainerDispatchService } from '../../trainning-container/authorized/container-dispatch.service';
import { TrainningContainerAuthorizedService } from '../../trainning-container/authorized/trainning-container.authorized.service';

/** MODEL-SERVE-020-T04. How the Model predictions route names a population in
 *  the refusal the Retrain tab shows verbatim. `holdout` is the new version's
 *  series on the current version's test data. */
const MODEL_POPULATION_LABEL: Record<PredictionPopulation, string> = {
  test: 'test data',
  holdout: 'test data the current version was scored on',
  // MODEL-FLOW-028-T01. Draft-route only — the Model route's own enum
  // (`ModelRunPredictionPopulationEnum`) never carries it — but the record is
  // keyed on the shared type, so it needs an entry.
  'cv-oof': 'cross-validation folds',
};

/**
 * What a run is launched from. `CreateTrainingRunDto` with `algorithm` widened
 * from the public enum to any string, so the import route can launch an
 * `imported` run through the same path — while the public draft-run route,
 * which validates against `TrainingAlgorithmEnum`, still cannot (MODEL-IMPORT-004).
 */
export type LaunchRunRequest = Omit<CreateTrainingRunDto, 'algorithm'> & {
  algorithm: string;
};

/** Anything longer than this and the token, not the run, is the risk. */
const RUN_TOKEN_TTL_MS = 12 * 60 * 60 * 1000;
/** A chronological split needs enough labelled rows on BOTH sides to mean
 *  anything. Enforced here so a doomed run never reaches a container. */
const MIN_LABELLED_ROWS = 30;

@Injectable()
export class ModelRunLaunchAuthorizedService {
  private readonly log = new Logger(ModelRunLaunchAuthorizedService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly runner: TrainningContainerAuthorizedService,
    private readonly dispatch: ContainerDispatchService,
  ) {}

  private async assertHasAccess(
    workspaceId: string,
    userId: string,
    userRole: string,
  ) {
    if (userRole === 'ADMIN') return;

    const workspace = await this.prisma.workspace.findFirst({
      where: { id: workspaceId, ownerId: userId },
      select: { id: true },
    });
    if (workspace) return;
    const member = await this.prisma.workspaceMember.findFirst({
      where: { workspaceId, userId },
    });
    if (!member)
      throw new AppException({
        statusCode: 403,
        message: 'Forbidden',
        type: 'ERROR',
      });
  }

  /**
   * Validates the submitted artifact/target/split against the FINAL
   * artifact it names and returns the run-row fields that do not depend on
   * ownership. Shared by both `createRunService` (Model-owned) and
   * `createDraftRunService` (ModelDraft-owned, MODEL-FLOW-003) so the two
   * cannot drift on what makes a run trainable — see this file's own
   * history (MODEL-FLOW-000-T01) for what happens when they do.
   *
   * Deliberately reads target/algorithm/hyperparameters/split FROM THE
   * REQUEST BODY, never off a ModelDraft row: `useModelDraftSync` PATCHes
   * the draft on a 600ms debounce and swallows failures silently, so the
   * draft can be stale at the instant Start Training is clicked. The body
   * is what the run row records and what makes the run reproducible.
   */
  private async buildRunData(dto: LaunchRunRequest) {
    const artifact = await this.prisma.datasetArtifact.findUnique({
      where: { id: dto.goldArtifactId },
    });
    if (!artifact) throw new NotFoundException('Artifact not found');
    if (artifact.type !== 'FINAL') {
      throw new BadRequestException(
        `Artifact ${artifact.id} is ${artifact.type}. Training reads the ` +
          `dataset's committed FINAL artifact — save the dataset first.`,
      );
    }
    if (!artifact.checksum) {
      // A backfilled row (DS-LAKE-002) carries an empty checksum. Without one
      // the container has nothing to verify against, and the run's
      // reproducibility claim would be a lie. checksum_of() can repair this.
      throw new BadRequestException(
        `Artifact ${artifact.id} has no recorded checksum — it predates ` +
          `checksum tracking. Re-verify it before training.`,
      );
    }
    // `datasetId` is nullable on the artifact but REQUIRED on the run row: a
    // run must be traceable back to a dataset, and a null here means the
    // artifact is a draft/orphan that nothing should be trained on yet.
    if (!artifact.datasetId) {
      throw new BadRequestException(
        `Artifact ${artifact.id} is not attached to a dataset — it cannot be ` +
          `trained on until its draft is saved.`,
      );
    }

    // Y must exist in the artifact as stored, not merely in the dataset's tag
    // list: select_columns and applyFeatures both change the column set, so
    // the dataset row's `tags` is not the artifact's schema.
    const meta = await fetchArtifactMetadata(artifact.objectKey);
    if (!meta.tags.includes(dto.targetY)) {
      throw new BadRequestException(
        `'${dto.targetY}' is not a column in this artifact. It has ` +
          `${meta.tags.length} tags — check the target survived column selection.`,
      );
    }
    if (meta.row_count < MIN_LABELLED_ROWS) {
      throw new BadRequestException(
        `Artifact has ${meta.row_count} rows; a chronological split needs at ` +
          `least ${MIN_LABELLED_ROWS}. Note this is the ROW count — rows whose ` +
          `target is not Good are dropped inside the run, so the labelled ` +
          `count can be far lower.`,
      );
    }

    // MODEL-FLOW-016-T03/T07. Two CONFIG-TIME refusals for a CV run, both
    // fired here rather than inside the container: this feature's own
    // requirement is to refuse "before k fits are paid for", and a
    // container that spawns only to die on its own backstop has already
    // cost the artifact download and the queue slot.
    if (dto.nSplits !== undefined) {
      // (a) T01(c): CV is TABULAR ONLY. lstm/gru cut on WINDOW count, not
      // labelled-row count (chronological_split_windows), a fold rule
      // this feature deliberately does not implement. train.py refuses
      // the same pair as a fit-time backstop.
      if (dto.algorithm === 'lstm' || dto.algorithm === 'gru') {
        throw new BadRequestException(
          `Cross-validation is not available for ${dto.algorithm}: sequence ` +
            `models split on window count, not labelled rows, which this ` +
            `feature does not implement. Use a chronological split instead.`,
        );
      }
      // (b) T07's own precondition (finding 6). A CV run produces NO
      // predictions.parquet by design — its only prediction series comes
      // from the separate, user-triggered holdout-scoring phase
      // (ModelRunScoreAuthorizedService). With no holdout on the dataset
      // that phase can never run, so the user would pay for k+1 fits and
      // receive fold metrics with no way to ever score the model that
      // actually ships. Refused at config time, with the reason named.
      const holdout = await findHoldoutArtifact(this.prisma, artifact.id);
      if (!holdout) {
        throw new BadRequestException(
          `This dataset has no validation holdout, so a cross-validation ` +
            `run could never be scored: CV reports fold metrics for the ` +
            `configuration and writes no predictions, and the saved model's ` +
            `own score comes from the holdout. Pick a holdout window when ` +
            `saving the dataset, or use a chronological split instead.`,
        );
      }
    }

    return {
      datasetId: artifact.datasetId,
      goldArtifactId: artifact.id,
      goldObjectKey: artifact.objectKey,
      artifactChecksum: artifact.checksum,
      featureSpecKey: artifact.featureSpecKey,
      // MODEL-FLOW-019-T31. Both undefined — and so NULL — for every ordinary
      // launch. Recorded as the REQUEST: what the run actually trained on is
      // its own manifest's `feature_columns`, and the container refuses
      // outright when a named column is absent, so the two agree or the run
      // failed. Never the other way round, which would let a row claim an `n`
      // it was not fit at.
      featureColumns: dto.featureColumns ?? undefined,
      sweepId: dto.sweepId ?? undefined,
      sweepSeedRunId: dto.sweepSeedRunId ?? undefined,
      targetY: dto.targetY,
      algorithm: dto.algorithm,
      hyperparameters: dto.hyperparameters ?? {},
      // Generated, not defaulted to a constant: a fixed seed across every
      // run hides variance, and an unrecorded one makes replay impossible.
      seed: dto.seed ?? randomInt(1, 2 ** 31 - 1),
      // MODEL-FLOW-016-T03. `n_splits` is the ONLY field known at creation
      // for a CV run — source_rows/labelled_rows/distinct_labelled_values
      // and the per-fold cuts are all filled by the container, for the
      // same reason cut_timestamp is below: they cannot be known until
      // non-Good target rows are dropped. NOT capped against
      // max_admissible_k here: that needs a full artifact read
      // (/split-stats), which the panel has already done at config time
      // and which train.py re-checks as a fit-time backstop — doing it a
      // third time would make Start Training wait on a second read of the
      // whole artifact.
      splitSpec:
        dto.nSplits !== undefined
          ? { method: 'cv_expanding' as const, n_splits: dto.nSplits }
          : {
              method: 'chronological' as const,
              ratio: dto.trainTestSplit ?? 0.8,
              // cut_timestamp/train_rows/test_rows are filled by the
              // container — they cannot be known until non-Good target
              // rows are dropped.
            },
    };
  }

  /** Mint a run token and its hash. The plaintext never touches a DB row.
   *  MODEL-FLOW-016-T07: extracted to `@/lib/mint-run-token` — the scoring
   *  trigger needs the identical mint a second time. */
  private mintToken(): { token: string; tokenHash: string } {
    return mintRunToken();
  }

  /**
   * MODEL-FLOW-014-T06. Freezes the Split Distribution panel's own record
   * of what the user was looking at when they pressed Start Training —
   * fire-and-forget, mirroring `trackSpawn`'s own shape, called AFTER the
   * run row exists (never inside `buildRunData`, which sits in the Start
   * Training request path: `/split-stats` runs at `PYTHON_TIMEOUT.metadata`
   * = 300,000ms, and a second full-artifact read there would make pressing
   * Start Training wait on it).
   *
   * Calls `postToPython` DIRECTLY, not `getArtifactSplitStatsService` —
   * that method opens with `assertDatasetAccess(datasetId, user)`, and this
   * helper has no `user`: authorization already happened when the run was
   * created (`assertDraftWritable`/`assertDraftAccess` above), and
   * re-checking it here would be re-authorizing a decision already made
   * against a background call that has nothing to check it with.
   *
   * `splitRatio`/`sampleRows`/`outlierCap` are pinned to what
   * `getArtifactSplitStatsService` sends when the client omits them
   * (server defaults) — the panel's own default request never sends
   * `sampleRows`/`outlierCap` either, so the two stay in sync by
   * construction, not by copying a second set of constants.
   *
   * A failure logs and leaves `splitStats` null — structurally incapable of
   * failing the run itself, since this fires after the row is already
   * durable and the transaction that created it has already committed.
   */
  private freezeSplitStats(
    runId: string,
    objectKey: string,
    targetY: string,
    // MODEL-FLOW-016-T07. The run's OWN splitSpec, not a bare ratio: this
    // endpoint takes EXACTLY ONE of split_ratio / n_splits (its own
    // `_exactly_one_of_ratio_or_splits` validator, schemas/preprocess.py),
    // and a CV run sending split_ratio would freeze a plausible-looking
    // ratio-mode cut for a run that never used one — the "looks like
    // success" failure class this feature's ledger keeps naming, and the
    // exact precondition finding 12 recorded against this function.
    splitSpec:
      | { method: 'chronological'; ratio: number }
      | {
          method: 'cv_expanding';
          n_splits: number;
        },
    tags: string[],
  ): void {
    void postToPython(
      '/v1/preprocess/split-stats',
      {
        source_key: objectKey,
        tags,
        target_y: targetY,
        ...(splitSpec.method === 'cv_expanding'
          ? { n_splits: splitSpec.n_splits }
          : { split_ratio: splitSpec.ratio }),
      },
      PYTHON_TIMEOUT.metadata,
    )
      .then(async (raw) => {
        // Same convention `getArtifactSplitStatsService` uses — parsed, not
        // cast, so a connector shape change is a loud failure here too,
        // not a silently wrong sidecar.
        const splitStats = PythonSplitStatsSchema.parse(raw);
        await this.prisma.modelTrainingRun.update({
          where: { id: runId },
          data: { splitStats },
        });
      })
      .catch((err) => {
        // Never fails the run — this fires well after the run row and the
        // spawned container are both already real. A run whose split
        // distribution was never recorded reads as "not recorded for this
        // run" (the honest-legacy-null pattern), same as any legacy row.
        const reason = err instanceof Error ? err.message : String(err);
        this.log.warn(`freezeSplitStats failed for run ${runId}: ${reason}`);
      });
  }

  // NOTE: this method and its three siblings below (cancelRunService,
  // listRunsService, getRunService — the Model-scoped twins of the
  // draft-scoped methods further down) still return the raw Prisma row, not
  // the {statusCode, message, type, data} envelope. Left as-is because
  // nothing in apps/client calls authorized/model/.../runs today (confirmed
  // by grep) — but the draft-scoped versions had this EXACT bug in
  // production (client `.data.id` on an unwrapped response, throwing
  // "Cannot read properties of undefined"), so wrap these the same way
  // before wiring any real caller to this path.
  async createRunService(
    modelId: string,
    dto: CreateTrainingRunDto,
    userId: string,
    role: string,
  ) {
    await this.assertModelAccess(modelId, userId, role);
    return this.launchModelRun(modelId, dto);
  }

  /**
   * MODEL-SERVE-004. The Model-scoped twin of `launchDraftRun`, split out of
   * `createRunService` for exactly the reason MODEL-FLOW-005 split
   * `createDraftRunService`: a retrain job's SECOND and later candidates are
   * launched by the run-completion webhook (container -> backend via
   * RunTokenGuard), a request with no user session in it at all.
   * Authorization for the whole search happens ONCE, when the retrain job is
   * created (`ModelRetrainAuthorizedService`'s own access gate).
   *
   * `createRunService` keeps its behaviour by calling this — same
   * `buildRunData` validation, same token mint, same fire-and-forget
   * `trackSpawn`.
   *
   * Two deliberate differences from `launchDraftRun`, neither an omission:
   *  - no transaction, because there is no second write: a Model has no
   *    `currentRunId` pointer for the run to be atomic with (that field
   *    belongs to ModelDraft, and the retrain path must never write it —
   *    this ledger's own definition of done forbids writing any MODEL-FLOW
   *    wizard path);
   *  - `freezeSplitStats` is not called, matching `launchDraftRun`'s own rule
   *    for a candidate run: N candidates share one split, so freezing per
   *    candidate is N redundant full-artifact reads for one identical answer.
   *    A retrain is always a candidate job today; if a single Model-scoped
   *    run ever gets a caller, freeze it there, not here.
   */
  async launchModelRun(
    modelId: string,
    dto: CreateTrainingRunDto,
    candidateJobId?: string,
  ) {
    const runData = await this.buildRunData(dto);
    const { tokenHash } = this.mintToken();

    const run = await this.prisma.modelTrainingRun.create({
      data: {
        ...runData,
        modelId,
        candidateJobId: candidateJobId ?? null,
        imageDigest: this.runner.imageDigest,
        tokenHash,
        tokenExpiresAt: new Date(Date.now() + RUN_TOKEN_TTL_MS),
        status: 'QUEUED',
      },
      omit: { tokenHash: true },
    });

    void this.dispatch.enqueue('train', run.id);
    return run;
  }

  /** Draft lifecycle gate shared by every write path below — a draft that is
   *  SAVED or ABANDONED must refuse a new run, whether that run is the
   *  user's own POST (`createDraftRunService`) or one launched by the
   *  candidate-job chain (`launchDraftRun`, MODEL-FLOW-005), well after the
   *  user's own request has finished. */
  private assertDraftWritableStatus(draftId: string, status: string): void {
    if (status === 'SAVED') {
      throw new BadRequestException(
        `Draft ${draftId} has already been saved as a Model — its runs are ` +
          `frozen. Start a new draft to train again.`,
      );
    }
    if (status === 'ABANDONED') {
      throw new BadRequestException(`Draft ${draftId} has been abandoned.`);
    }
  }

  /**
   * PUBLIC: the access+lifecycle gate `ModelCandidateJobAuthorizedService.
   * createJob` (MODEL-FLOW-005, generalized by MODEL-FLOW-013) needs before
   * creating a job's first run —
   * the same check `createDraftRunService` runs for a single run, exposed
   * once rather than reimplemented. `assertDraftAccess` stays private
   * (still only meaningful within a request that HAS a user/role to check);
   * this is the one door into it from outside this class.
   */
  async assertDraftWritable(draftId: string, userId: string, role: string) {
    const draft = await this.assertDraftAccess(draftId, userId, role);
    this.assertDraftWritableStatus(draftId, draft.status);
    return draft;
  }

  /** PUBLIC read-only counterpart to `assertDraftWritable` — access only, no
   *  lifecycle refusal. A SAVED or ABANDONED draft's candidate-job history is
   *  still legitimately readable; only NEW writes are refused for those. */
  async assertDraftReadable(draftId: string, userId: string, role: string) {
    return this.assertDraftAccess(draftId, userId, role);
  }

  /**
   * Same run-creation path as `createRunService`, keyed by a ModelDraft
   * instead of a Model (MODEL-FLOW-003) — the whole point of the refactor:
   * training must be able to run before a persistent Model exists.
   * Creates NO Model row and never reads or writes one.
   */
  async createDraftRunService(
    draftId: string,
    dto: CreateTrainingRunDto,
    userId: string,
    role: string,
  ) {
    await this.assertDraftWritable(draftId, userId, role);
    const run = await this.launchDraftRun(draftId, dto);
    // Envelope matches ModelDraftAuthorizedService's — same
    // authorized/model-drafts prefix, same client (services/model-draft.ts's
    // modelDraftRunService) unwraps `.data` on every call, same as it
    // already does for the draft CRUD methods next to this one. Returning
    // the raw row here (as this used to) makes `created.data.id` throw
    // "Cannot read properties of undefined (reading 'id')" client-side even
    // though the container spawned fine — the DB row and the container are
    // real, only the HTTP response shape was wrong.
    return {
      statusCode: 201,
      message: 'Training run created',
      type: 'SUCCESS' as const,
      data: run,
    };
  }

  /**
   * The actual run-creation write, with NO user/role parameter — the raw
   * row, not the envelope. Split out of `createDraftRunService` for
   * MODEL-FLOW-005: a candidate job's SECOND and later runs are launched
   * by the run-COMPLETION webhook (container -> backend via RunTokenGuard),
   * a request with no user session in it at all. Authorization for the
   * whole search happens ONCE, when the job itself is created
   * (`assertDraftWritable` above) — re-checking it on every chained run
   * would be re-authorizing a decision the user already made, against a
   * request that has nothing to check it with.
   *
   * The lifecycle guard is re-checked here regardless: a user can abandon a
   * draft mid-search, and the chain must not keep spawning containers
   * against one that no longer wants them.
   */
  async launchDraftRun(
    draftId: string,
    dto: LaunchRunRequest,
    candidateJobId?: string,
  ) {
    const draft = await this.prisma.modelDraft.findUnique({
      where: { id: draftId },
      select: { status: true },
    });
    if (!draft) throw new NotFoundException('Model draft not found');
    this.assertDraftWritableStatus(draftId, draft.status);

    const runData = await this.buildRunData(dto);
    const { tokenHash } = this.mintToken();

    // Interactive transaction, not the array form: the draft update needs
    // the run's generated id, so the two writes cannot be independent
    // statements — but they must still land atomically, or a reader could
    // observe a run with no draft pointing at it yet as "current".
    const run = await this.prisma.$transaction(async (tx) => {
      const created = await tx.modelTrainingRun.create({
        data: {
          ...runData,
          modelDraftId: draftId,
          candidateJobId: candidateJobId ?? null,
          imageDigest: this.runner.imageDigest,
          tokenHash,
          tokenExpiresAt: new Date(Date.now() + RUN_TOKEN_TTL_MS),
          status: 'QUEUED',
        },
        omit: { tokenHash: true },
      });
      // MODEL-FLOW-018-T02. `selectedRunId` CLEARED on every new launch —
      // a standalone selection must not outlive the run set it was made
      // against; the user's most recent explicit choice always wins, and a
      // fresh launch has no choice of its own yet.
      await tx.modelDraft.update({
        where: { id: draftId },
        data: { currentRunId: created.id, selectedRunId: null },
      });
      return created;
    });

    void this.dispatch.enqueue('train', run.id);

    // MODEL-FLOW-014-T06. Single-run launches only — a candidate run shares
    // its split with every other candidate in the same job, so freezing per
    // candidate would be N redundant artifact reads for one identical
    // answer; a candidate's provenance belongs to its job, not this column.
    if (!candidateJobId) {
      this.freezeSplitStats(
        run.id,
        runData.goldObjectKey,
        runData.targetY,
        runData.splitSpec,
        dto.splitStatsTags ?? [dto.targetY],
      );
    }

    return run;
  }

  async cancelRunService(
    modelId: string,
    runId: string,
    userId: string,
    role: string,
  ) {
    await this.assertModelAccess(modelId, userId, role);
    const run = await this.prisma.modelTrainingRun.findFirst({
      where: { id: runId, modelId },
      omit: { tokenHash: true },
    });
    if (!run) throw new NotFoundException();
    if (run.status !== 'QUEUED' && run.status !== 'RUNNING') return run;

    await this.dispatch.remove('train', runId);
    if (run.containerId) await this.runner.kill(run.containerId);
    const canceled = await this.prisma.modelTrainingRun.update({
      where: { id: runId },
      // Token invalidated in the same write: a killed container that survives
      // long enough to POST /complete must not be able to.
      omit: { tokenHash: true },

      data: {
        status: 'CANCELED',
        finishedAt: new Date(),
        tokenExpiresAt: new Date(0),
      },
    });
    return canceled;
  }

  async cancelDraftRunService(
    draftId: string,
    runId: string,
    userId: string,
    role: string,
  ) {
    await this.assertDraftAccess(draftId, userId, role);
    const run = await this.prisma.modelTrainingRun.findFirst({
      where: { id: runId, modelDraftId: draftId },
      omit: { tokenHash: true },
    });
    if (!run) throw new NotFoundException();
    // Same envelope as the rest of this draft-run resource — see
    // createDraftRunService's comment for why. Two return points here
    // (already-terminal vs. actually canceled) both need it.
    if (run.status !== 'QUEUED' && run.status !== 'RUNNING') {
      return {
        statusCode: 200,
        message: `Run already ${run.status.toLowerCase()}`,
        type: 'SUCCESS' as const,
        data: run,
      };
    }

    await this.dispatch.remove('train', runId);
    if (run.containerId) await this.runner.kill(run.containerId);
    const canceled = await this.prisma.modelTrainingRun.update({
      where: { id: runId },
      omit: { tokenHash: true },
      data: {
        status: 'CANCELED',
        finishedAt: new Date(),
        tokenExpiresAt: new Date(0),
      },
    });
    return {
      statusCode: 200,
      message: 'Training run canceled',
      type: 'SUCCESS' as const,
      data: canceled,
    };
  }

  async listRunsService(modelId: string, userId: string, role: string) {
    await this.assertModelAccess(modelId, userId, role);
    const runs = await this.prisma.modelTrainingRun.findMany({
      where: { modelId },
      omit: { tokenHash: true },

      orderBy: { createdAt: 'desc' },
    });
    return runs;
  }

  async listDraftRunsService(draftId: string, userId: string, role: string) {
    await this.assertDraftAccess(draftId, userId, role);
    const runs = await this.prisma.modelTrainingRun.findMany({
      where: { modelDraftId: draftId },
      omit: { tokenHash: true },
      orderBy: { createdAt: 'desc' },
    });
    // MODEL-FLOW-038. Whether each run belongs to a grid-search job, so the
    // Run parameters card knows to fetch its ranked combinations and does not
    // spend a request on every other run. One query for all jobs involved.
    const jobIds = [
      ...new Set(
        runs.flatMap((r) => (r.candidateJobId ? [r.candidateJobId] : [])),
      ),
    ];
    const jobs =
      jobIds.length > 0
        ? await this.prisma.modelCandidateJob.findMany({
            where: { id: { in: jobIds } },
            select: { id: true, candidates: true },
          })
        : [];
    const gridJobIds = new Set(
      jobs.filter((j) => gridOfJob(j.candidates)).map((j) => j.id),
    );
    // Same envelope as the rest of this draft-run resource — see
    // createDraftRunService's comment for why.
    return {
      statusCode: 200,
      message: 'Training runs fetched',
      type: 'SUCCESS' as const,
      data: runs.map((r) => ({
        ...r,
        isGridSearch: r.candidateJobId
          ? gridJobIds.has(r.candidateJobId)
          : false,
      })),
    };
  }

  async getRunService(
    modelId: string,
    runId: string,
    userId: string,
    role: string,
  ) {
    await this.assertModelAccess(modelId, userId, role);
    const run = await this.prisma.modelTrainingRun.findFirst({
      where: { id: runId, modelId },
      omit: { tokenHash: true },
      include: { logs: { orderBy: { createdAt: 'asc' }, take: 500 } },
    });
    if (!run) throw new NotFoundException();
    return run;
  }

  /** CONTAINER-QUEUE-001. Training runs queued before this one. A guide for
   *  the waiting message, not a promise: higher-priority work can still pass. */
  queuedRunsAhead(createdAt: Date): Promise<number> {
    return this.prisma.modelTrainingRun.count({
      where: { status: 'QUEUED', createdAt: { lt: createdAt } },
    });
  }

  /**
   * Draft-scoped twin of `getRunService` — required for Step 2/3 polling
   * (MODEL-FLOW-003-T09): a wizard run has `modelId: null` until Save Model
   * adopts it, so the model-keyed lookup above always 404s for it.
   */
  async getDraftRunService(
    draftId: string,
    runId: string,
    userId: string,
    role: string,
  ) {
    await this.assertDraftAccess(draftId, userId, role);
    const run = await this.prisma.modelTrainingRun.findFirst({
      where: { id: runId, modelDraftId: draftId },
      omit: { tokenHash: true },
      include: { logs: { orderBy: { createdAt: 'asc' }, take: 500 } },
    });
    if (!run) throw new NotFoundException();

    const queuedAhead =
      run.status === 'QUEUED'
        ? await this.queuedRunsAhead(run.createdAt)
        : null;

    // MODEL-FLOW-016-T11. `cvFoldsKey` is only a pointer — Step 4/5's own
    // per-fold table needs the actual records. Read here, once, attached
    // to the same response the 2.5s poll loop already fetches, rather than
    // a second client-facing endpoint/hook (the `lossHistory` precedent in
    // `advanceJobForRun` reads the same way, attached, never its own
    // route). A read failure is soft — log and fall back to null, never
    // fail the whole run fetch over one auxiliary table this endpoint's
    // callers do not all need every tick.
    let cvFolds: Awaited<ReturnType<typeof getRunCvFolds>> | null = null;
    if (run.cvFoldsKey) {
      try {
        cvFolds = await getRunCvFolds(run.cvFoldsKey);
      } catch (err) {
        this.log.error(
          `getDraftRunService: could not read cv_folds for run ${runId}`,
          err,
        );
      }
    }

    // MODEL-FLOW-019-T09. Same soft-read shape as cvFolds immediately
    // above: a storage hiccup must never fail this whole run fetch over one
    // auxiliary artifact not every caller needs on every tick.
    let featureImportance: Awaited<
      ReturnType<typeof getRunFeatureImportance>
    > | null = null;
    if (run.featureImportanceKey) {
      try {
        featureImportance = await getRunFeatureImportance(
          run.featureImportanceKey,
        );
      } catch (err) {
        this.log.error(
          `getDraftRunService: could not read feature_importance for run ${runId}`,
          err,
        );
      }
    }

    // MODEL-FLOW-023-T10. Same soft-read shape as cvFolds/featureImportance
    // immediately above — a storage hiccup must never fail this whole run
    // fetch over one auxiliary artifact not every caller needs on every
    // tick. `null` for every run whose strategy did not score a permutation
    // population (everything except lstm/gru today), the same
    // honest-absence the run row's own null column already states.
    let permutationImportance: Awaited<
      ReturnType<typeof getRunPermutationImportance>
    > | null = null;
    if (run.permutationImportanceKey) {
      try {
        permutationImportance = await getRunPermutationImportance(
          run.permutationImportanceKey,
        );
      } catch (err) {
        this.log.error(
          `getDraftRunService: could not read permutation_importance for run ${runId}`,
          err,
        );
      }
    }

    // MODEL-FLOW-038. A grid-search run's ranked combinations, same soft-read
    // shape as the artifacts above. The job lookup is skipped for a run that
    // belongs to no job.
    const gridJob = run.candidateJobId
      ? await this.prisma.modelCandidateJob.findUnique({
          where: { id: run.candidateJobId },
          select: { candidates: true },
        })
      : null;
    const gridSearch = await readGridSearch(run, gridJob?.candidates, this.log);

    // Same envelope fix as createDraftRunService, and arguably the more
    // load-bearing half of it: this is what the 2.5s poll loop
    // (use-model-training.ts pollRun) calls on every tick, so an unwrapped
    // response here breaks the SAME way even for a run that WAS created
    // successfully by a caller that doesn't hit the create-time crash.
    return {
      statusCode: 200,
      message: 'Training run fetched',
      type: 'SUCCESS' as const,
      data: {
        ...run,
        queuedAhead,
        cvFolds,
        featureImportance,
        permutationImportance,
        gridSearch,
      },
    };
  }

  /**
   * MODEL-FLOW-004. Actual/predicted series for one draft-scoped run's test
   * split, for Step 4 Evaluation. `predictionsKey`/`manifestKey` are read
   * off the run row, never accepted from the request — the same discipline
   * `mintUploadUrls` applies on the write side. Refuses (404) a run that
   * has not SUCCEEDED or has no `predictionsKey`, naming which: a run still
   * training or one that FAILED has nothing to show, and the caller needs
   * to know which case it is to render the right empty state.
   */
  async getDraftRunPredictionsService(
    draftId: string,
    runId: string,
    userId: string,
    role: string,
    population: PredictionPopulation = 'test',
  ) {
    await this.assertDraftAccess(draftId, userId, role);
    const run = await this.prisma.modelTrainingRun.findFirst({
      where: { id: runId, modelDraftId: draftId },
      select: {
        status: true,
        cvFoldsKey: true,
        predictionsKey: true,
        holdoutPredictionsKey: true,
        manifestKey: true,
      },
    });
    if (!run) throw new NotFoundException('Training run not found');
    return this.readRunSeries(run, population);
  }

  /**
   * MODEL-SERVE-020-T04. Model-scoped twin of `getDraftRunPredictionsService`
   * — a retrain candidate is owned by the Model (`modelDraftId` null), so the
   * draft route's `modelDraftId = draftId` filter can never find it and the
   * Retrain tab's charts had no way to read a series.
   *
   * The run is looked up by `{id, modelId}` together, so a runId belonging to
   * ANOTHER model is a plain 404 — never a series read across models. Access
   * is the same read-level workspace check `getRunService` already applies
   * (a viewer may read; only triggering a retrain needs editor).
   *
   * `new_data_holdout` is the rows a retrain set aside from the new dataset.
   * Nothing persists that series yet (the trainer discards the per-row frame —
   * MODEL-SERVE-020-T06), so it answers 404 with that reason rather than an
   * empty 200 that a chart would draw as if it were data.
   */
  async getRunPredictionsService(
    modelId: string,
    runId: string,
    userId: string,
    role: string,
    population: ModelRunPredictionPopulation = 'test',
  ) {
    await this.assertModelAccess(modelId, userId, role);
    const run = await this.prisma.modelTrainingRun.findFirst({
      where: { id: runId, modelId },
      select: {
        status: true,
        cvFoldsKey: true,
        predictionsKey: true,
        holdoutPredictionsKey: true,
        newDataHoldoutPredictionsKey: true,
        incumbentNewDataHoldoutPredictionsKey: true,
        manifestKey: true,
      },
    });
    if (!run) throw new NotFoundException('Training run not found');
    if (population === 'new_data_holdout') {
      // Its own column, not a `predictionKeyFor` branch: that function is the
      // draft/batch routes' rule and has no notion of a retrain's window.
      if (run.status !== 'SUCCEEDED') {
        throw new AppException({
          statusCode: 404,
          message: `Training run has not succeeded (status: ${run.status}); no predictions to show.`,
          type: 'ERROR',
        });
      }
      if (!run.newDataHoldoutPredictionsKey) {
        throw new AppException({
          statusCode: 404,
          message:
            'No predictions were recorded for the new data set aside in this ' +
            'retrain.',
          type: 'ERROR',
        });
      }
      return this.readPredictions(
        run.newDataHoldoutPredictionsKey,
        run.manifestKey,
      );
    }
    // MODEL-SERVE-021. The current PRODUCTION version's OWN series on the
    // SAME window above — scored inside THIS candidate run's training
    // container (see `prepareNewDataOnlyComparison`/the trainer's
    // `_score_new_data_holdout_if_present`), read off this same run row.
    // Absent for every run that is not a NEW_DATA_ONLY candidate, one whose
    // incumbent could not be resolved (lstm/gru, or a version recording no
    // feature_columns), or whose scoring soft-failed — honest absence, never
    // an empty 200 a chart would draw as if it were data.
    if (population === 'current_new_data_holdout') {
      if (run.status !== 'SUCCEEDED') {
        throw new AppException({
          statusCode: 404,
          message: `Training run has not succeeded (status: ${run.status}); no predictions to show.`,
          type: 'ERROR',
        });
      }
      if (!run.incumbentNewDataHoldoutPredictionsKey) {
        throw new AppException({
          statusCode: 404,
          message:
            'The current version could not be scored on the same validation ' +
            'window for this retrain.',
          type: 'ERROR',
        });
      }
      return this.readPredictions(
        run.incumbentNewDataHoldoutPredictionsKey,
        run.manifestKey,
      );
    }
    return this.readRunSeries(
      run,
      population,
      MODEL_POPULATION_LABEL[population],
    );
  }

  /**
   * The read both predictions routes share: refuse a run that has not
   * SUCCEEDED, resolve which key holds `population`, and parse it. One place
   * for the refusal wording, so the draft and Model routes cannot drift.
   */
  private async readRunSeries(
    run: {
      status: string;
      cvFoldsKey: string | null;
      predictionsKey: string | null;
      holdoutPredictionsKey: string | null;
      manifestKey: string | null;
    },
    population: PredictionPopulation,
    /** Plain words for the refusal. Omitted, the message keeps the draft
     *  route's raw `test`/`holdout` wording (the wizard's own vocabulary,
     *  unchanged); the Model route passes this because its message reaches
     *  the Retrain tab verbatim and operator-facing copy never says
     *  "holdout". */
    populationLabel?: string,
  ) {
    if (run.status !== 'SUCCEEDED') {
      throw new AppException({
        statusCode: 404,
        message: `Training run has not succeeded (status: ${run.status}); no predictions to show.`,
        type: 'ERROR',
      });
    }
    // MODEL-FLOW-019-T20. Names the POPULATION in the refusal, not just the
    // absence: "no predictions artifact" was unambiguous when a run had at
    // most one series, and is not any more — a scored non-CV run has a test
    // split and a holdout, and a caller needs to know which one is missing.
    const sourceKey = predictionKeyFor(run, population);
    if (!sourceKey) {
      throw new AppException({
        statusCode: 404,
        message: populationLabel
          ? `Training run succeeded but recorded no predictions for the ${populationLabel}.`
          : `Training run succeeded but recorded no ${population} predictions artifact.`,
        type: 'ERROR',
      });
    }

    return this.readPredictions(sourceKey, run.manifestKey);
  }

  /** Parse one predictions object and wrap it in the routes' envelope. */
  /**
   * MODEL-SERVE-026-T05. A retrain candidate's CV-gap series — every
   * expanding fold's test rows with the candidate configuration's fold-fit
   * prediction and the current version's (null before its own cut). Its own
   * route, not a `population` of the predictions route: the shape carries
   * `fold` and a second prediction. Every missing case is a 404 naming why,
   * never an empty 200 a panel would read as "no gap".
   */
  async getRunCvGapService(
    modelId: string,
    runId: string,
    userId: string,
    role: string,
  ) {
    await this.assertModelAccess(modelId, userId, role);
    const run = await this.prisma.modelTrainingRun.findFirst({
      where: { id: runId, modelId },
      select: { status: true, candidateJobId: true },
    });
    if (!run) throw new NotFoundException('Training run not found');
    const job = run.candidateJobId
      ? await this.prisma.modelCandidateJob.findUnique({
          where: { id: run.candidateJobId },
          select: { cvFolds: true },
        })
      : null;
    if (!job?.cvFolds) {
      throw new AppException({
        statusCode: 404,
        message: 'Cross-validation was not requested for this retrain.',
        type: 'ERROR',
      });
    }
    if (run.status !== 'SUCCEEDED') {
      throw new AppException({
        statusCode: 404,
        message: `Training run has not succeeded (status: ${run.status}); no cross-validation to show.`,
        type: 'ERROR',
      });
    }
    // No column records this key — `buildRunKey` convention. A run whose
    // trainer image predates cv_gap.py, or whose CV soft-failed, has no
    // object here and python answers 404 with its own reason.
    const data = await runCvGap(
      buildRunKey(
        { scope: 'model', id: modelId },
        runId,
        'cv_gap_predictions.parquet',
      ),
    );
    return {
      statusCode: 200,
      message: 'Cross-validation series fetched',
      type: 'SUCCESS' as const,
      data,
    };
  }

  private async readPredictions(sourceKey: string, manifestKey: string | null) {
    const predictions = await runPredictions({
      source_key: sourceKey,
      manifest_key: manifestKey,
    });

    return {
      statusCode: 200,
      message: 'Training run predictions fetched',
      type: 'SUCCESS' as const,
      data: predictions,
    };
  }

  /**
   * MODEL-FLOW-017-T02/T03. Decimated actual/predicted series for every run
   * in `runIds`, ONE call out to python — Step 4 Model Selection's overlay
   * + small-multiple charts need every terminal candidate's series at
   * once, not one `getDraftRunPredictionsService` request per candidate.
   *
   * Key-set input, not a job id (AC10): a MODEL-FLOW-018 `selectedRunId`
   * run has `candidateJobId = null`, so a job-keyed batch would silently
   * drop the standalone selection path's runs. Every key still comes off
   * the run rows, never the request — `runIds` names WHICH rows to read,
   * the row itself supplies the `predictionsKey` that is actually fetched,
   * same discipline `getDraftRunPredictionsService` applies to a single
   * run. `runIds` is already bounded to
   * MAX_PREDICTION_BATCH_RUN_IDS by `RunPredictionsBatchQuerySchema` (the
   * global ZodValidationPipe refuses an oversized list before this method
   * ever runs) — not re-checked here, so there is one place that bound is
   * declared.
   *
   * A run that is not SUCCEEDED or has no `predictionsKey` contributes no
   * series and is NOT an error — silently absent from the python call, and
   * the caller (client) already knows this from the candidate list's own
   * `status`/`predictionsKey` fields. A run id that does not belong to
   * this draft (wrong draft, or simply does not exist) is treated the
   * same way: dropped, not 404'd — a batch view of many candidates must
   * not fail the whole screen over one stale id.
   */
  async getDraftRunPredictionsBatchService(
    draftId: string,
    runIds: string[],
    userId: string,
    role: string,
    population: PredictionPopulation = 'test',
  ) {
    await this.assertDraftAccess(draftId, userId, role);

    const runs = await this.prisma.modelTrainingRun.findMany({
      where: { id: { in: runIds }, modelDraftId: draftId },
      select: {
        id: true,
        status: true,
        cvFoldsKey: true,
        predictionsKey: true,
        holdoutPredictionsKey: true,
      },
    });

    // MODEL-FLOW-019-T20. WHICH key carries the requested population is a
    // per-run question, not one this method may answer from `predictionsKey`
    // directly — that column is a CV run's HOLDOUT and a non-CV run's TEST
    // split. `predictionKeyFor` is the single place that rule lives.
    const withKey = runs.flatMap((run) => {
      if (run.status !== 'SUCCEEDED') return [];
      const key = predictionKeyFor(run, population);
      return key ? [{ id: run.id, key }] : [];
    });

    if (withKey.length === 0) {
      return {
        statusCode: 200,
        message: `No terminal candidate has a ${population} predictions artifact yet`,
        type: 'SUCCESS' as const,
        data: { results: [] },
      };
    }

    const keyToRunId = new Map(withKey.map(({ id, key }) => [key, id]));
    const batch = await runPredictionsBatch({
      keys: [...keyToRunId.keys()],
    });

    return {
      statusCode: 200,
      message: 'Training run predictions fetched',
      type: 'SUCCESS' as const,
      data: {
        results: batch.results.map((item) => ({
          ...item,
          runId: keyToRunId.get(item.source_key) ?? null,
        })),
      },
    };
  }

  private async assertModelAccess(
    modelId: string,
    userId: string,
    role: string,
  ) {
    // Existence + workspace membership. Duplicates the rule
    // `ModelAuthorizedService` applies for CRUD rather than delegating to it
    // — a direct call would create a ModelModule <-> ModelRunModule cycle.
    // Extracting a shared ModelAccessService is the fix, not forwardRef.
    const model = await this.prisma.model.findUnique({
      where: { id: modelId },
      select: { id: true, workspaceId: true },
    });
    if (!model) throw new NotFoundException('Model not found');
    await this.assertHasAccess(model.workspaceId, userId, role);
    return model;
  }

  /**
   * Draft twin of `assertModelAccess`, same duplication rationale: importing
   * `ModelDraftAuthorizedService` here would pull `ModelDraftModule` into
   * `ModelRunModule`, and this file's whole reason to hold run-creation
   * logic is that `ModelDraftAuthorizedService` cannot resolve an
   * artifact/training concern without the reverse import existing too.
   */
  private async assertDraftAccess(
    draftId: string,
    userId: string,
    role: string,
  ) {
    const draft = await this.prisma.modelDraft.findUnique({
      where: { id: draftId },
      select: { id: true, workspaceId: true, status: true },
    });
    if (!draft) throw new NotFoundException('Model draft not found');
    await this.assertHasAccess(draft.workspaceId, userId, role);
    return draft;
  }
}
