import { writeTagBlock } from '@/lib/notification-tags';
import { logEntry } from '@/lib/workspace-log';
import { Injectable, Logger } from '@nestjs/common';
import { PrismaService, PrismaTypes } from '@softsensor/prisma';
import { AppException } from '@softsensor/common';
import { wallClockToUtc } from '@/lib/plant-time';
import { notificationHeadline } from '@/lib/notification-headline';
import { SEQUENCE_ALGORITHMS } from '@/lib/sequence-model';
import { mintRunToken } from '@/lib/mint-run-token';
import {
  presignInferenceWindowObject,
  readLastInferencePrediction,
  presignInferenceWindowUpload,
} from '@/lib/python-preprocess-client';
import { inferenceWindowKey } from '@/lib/artifact-keys';
import {
  deriveMinRows,
  formatDtHour,
  windowEndFor,
  windowStartsBetween,
} from '@/lib/inference-windows';
import { classifyDeployStatus, isStale } from '@/lib/deploy-status';
import { redactUrls } from '@/lib/redact-urls';
import { computeLiveError, poolTruthStats } from '@/lib/live-error';
import {
  inferenceWindowMetricsSeries,
  inferenceWindowTruthSeries,
} from '@/lib/python-preprocess-client';
import { env } from '@/config/env.config';
import { flatMinutes } from '@/lib/tag-observation';
import { ModelServingAuthorizedService } from '../../model-serving/authorized/model-serving.authorized.service';
import { InferenceTruthSweeperService } from './inference-truth-sweeper.service';
import { InferenceWindowSchedulerService } from './inference-window-scheduler.service';
import {
  LivePredictDriverService,
  type LiveScoreOutcome,
} from './live-predict-driver.service';
import { InferenceWindowMonitoringService } from './inference-window-monitoring.authorized.service';
import {
  ModelInputStatusAuthorizedService,
  SCHEDULABLE_SOURCE_TYPES,
} from '../../model-version/authorized/model-input-status.authorized.service';
import { NotificationOutboxService } from '../../notification/core/notification-outbox.service';
import type {
  BackfillInferenceWindowsDto,
  InferenceTruthRangeQueryDto,
  RejoinInferenceTruthDto,
  InferenceWindowCompleteDto,
  InferenceWindowLogDto,
  InferenceWindowUploadUrlsDto,
  PutInferenceScheduleDto,
} from './dto/inference-window.authorized.dto';
import { canReadWithGrant } from '@/lib/workspace-permission';
import { dataSourceAccessWhere } from '@/lib/data-source-access';
import {
  buildOverrideFetchConfig,
  checkColumnTagMap,
  readLiveSourceOverride,
  type LiveSourceOverride,
} from '@/lib/live-source-override';

/**
 * MODEL-SERVE-013-T01. One data source, as a SETTINGS surface may see it.
 * `name`/`type` are null only for the `missing` status — an id whose
 * `DataSource` row is gone. `host`, `username` and the secret ciphertext are
 * deliberately absent: see `resolveScheduleSources`.
 *
 * EXPORTED because it reaches `getScheduleController`'s inferred return
 * type — a non-exported interface there fails the build's declaration emit
 * with TS4053, which is a BUILD failure, not merely a lint rule (the same
 * reason `model-retrain.authorized.service.ts`'s own `MetricTriple` is
 * exported). Left unexported, `nest build` fails and `nest start --watch`
 * silently keeps serving the last good dist.
 */
export interface ScheduleSourceRef {
  id: string;
  name: string | null;
  type: string | null;
  status: string;
}

/**
 * MODEL-SERVE-037-T02. What a settings surface needs to offer a live source
 * override. `required` is true only when none of the pinned dataset's
 * sources is schedulable (a CSV upload); `columns` are the training columns
 * to map (null when `required` is false, or they could not be read), and
 * `target` may optionally be mapped too, for the truth join.
 */
export interface LiveSourceOverrideInfo {
  required: boolean;
  columns: string[] | null;
  target: string | null;
  current: LiveSourceOverride | null;
}

type LiveSourceInput = NonNullable<PutInferenceScheduleDto['liveSource']>;

interface SourceBinding {
  sourceId: string;
  fetchConfig: PrismaTypes.InputJsonObject;
  rawFetchConfigRecord: Record<string, unknown>;
  /** Training column -> PI tag; empty for a dataset-derived binding. */
  columnTagMap: Record<string, string>;
}

const METRICS_FILENAME = 'metrics.json';
const PREDICTIONS_FILENAME = 'predictions.parquet';

/**
 * MODEL-SERVE-001-T10. The same 500 the training-run read
 * (`model-run-launch.authorized.service.ts`) and `listWindowsService` both
 * cap at, but taken from the OPPOSITE end — see `listLogsService`.
 */
const WINDOW_LOG_LIMIT = 500;

/** The peek (`models/views`' Console) holds a Model, never a window id. */
const LATEST_WINDOW = 'latest';

/**
 * Never a bare `findFirst` here: `InferenceWindow.tokenHash` is the
 * container's own bearer credential, and an explicit field list is what
 * keeps it off a client-facing response by construction rather than by
 * review. Same reason `getRunService` reaches for `omit: { tokenHash }`.
 */
/** `ModelVersion.promotionOverride` is `Json?` shaped
 *  `{actorId, actorName, reason, at}` (T06). Narrow it rather than trusting
 *  the column, and redact: the reason is operator-authored free text on a
 *  read boundary. */
function overrideReasonOf(value: unknown): string | null {
  if (!value || typeof value !== 'object') return null;
  const reason = (value as { reason?: unknown }).reason;
  return typeof reason === 'string' ? redactUrls(reason) : null;
}

const WINDOW_LOG_CONTEXT_SELECT = {
  id: true,
  status: true,
  windowStart: true,
  windowEnd: true,
  inputRows: true,
  missingPct: true,
  imageDigest: true,
  // VERIFIED LIVE 2026-09-14 against TM2: 20 of its 50 FAILED windows have a
  // `containerId` and a `startedAt` while `imageDigest` is STILL NULL. So
  // imageDigest is not the "did a container run" discriminator the schema
  // comment reads like — containerId is. Using the wrong one tells an
  // operator "no container" about 20 windows that had one.
  containerId: true,
  failureReason: true,
  attempts: true,
  startedAt: true,
  finishedAt: true,
} as const;

// Same TTL shape as PREDICTION_JOB_TOKEN_TTL_MS — bounded work.
const INFERENCE_WINDOW_TOKEN_TTL_MS = env.INFERENCE_WINDOW_TOKEN_TTL_MS;

/**
 * MODEL-SERVE-006. Its own module, matching the one-feature-per-module
 * convention `prediction-job`/`model-version` already follow — a different
 * caller for the container routes (InferenceWindowTokenGuard) than the
 * schedule/list/status/backfill/retry routes (JWT), the same split
 * PredictionJobAuthorizedService keeps.
 */
@Injectable()
export class InferenceWindowAuthorizedService {
  private readonly log = new Logger(InferenceWindowAuthorizedService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly descriptor: ModelServingAuthorizedService,
    private readonly truthSweeper: InferenceTruthSweeperService,
    // MODEL-SERVE-001-T21. Same module, no cycle: InferenceWindowMonitoring
    // Service's own constructor only takes PrismaService, so this is a
    // plain one-directional DI edge, not the cross-module kind this
    // module's own export comment already reasons about.
    private readonly monitoring: InferenceWindowMonitoringService,
    // MODEL-SERVE-001-T25. T15's live probe, reused for the enable-time
    // preflight. Cross-module (ModelVersionModule exports it) and acyclic —
    // see this module's own import comment.
    private readonly inputStatus: ModelInputStatusAuthorizedService,
    // MODEL-SERVE-011-T02. Same module, and acyclic: the scheduler's own
    // constructor takes PrismaService / TrainningContainerAuthorizedService /
    // ModelServingAuthorizedService and never this service. Injected for
    // ONE method -- `dispatchOne` -- so a manual run reuses the exact
    // dispatch path the tick uses rather than a second copy of it.
    private readonly scheduler: InferenceWindowSchedulerService,
    // MODEL-SERVE-011-T08. Same module, acyclic for the same reason the
    // scheduler edge is: this driver's constructor takes Prisma, the
    // scheduler and the serving descriptor service, and never this one.
    private readonly livePredict: LivePredictDriverService,
    // MODEL-SERVE-022-T03. Same module (NotificationCoreModule is imported
    // by InferenceWindowModule, see its own doc comment) — the DEPLOY
    // axis's three write-site events (PREFLIGHT_FAILED, MODEL_STARTED,
    // MODEL_STOPPED) enqueue from here rather than being derived by the
    // sweep (D08).
    private readonly notifications: NotificationOutboxService,
  ) {}

  /** Common fields every discrete DEPLOY-axis notification needs — kept in
   *  one place so the three call sites below cannot drift on workspace/model
   *  name resolution. Best-effort: `enqueueDiscrete` never throws. */
  private async notifyDeployEvent(
    modelId: string,
    event: 'PREFLIGHT_FAILED' | 'MODEL_STARTED' | 'MODEL_STOPPED',
    detail: string,
    rawDetailSuffix?: string | null,
  ): Promise<void> {
    // MODEL-SERVE-022. The WHOLE body is guarded, not just the enqueue —
    // this is called fire-and-forget (`void`) from three call sites, so
    // ANY throw here (including this method's own `model.findUnique`,
    // before `enqueueDiscrete`'s own try/catch is ever reached) would be an
    // unhandled rejection. Caught live: a test fixture returning a model
    // row with no `workspace` crashed the whole process under exactly this
    // shape before this guard existed.
    try {
      const model = await this.prisma.model.findUnique({
        where: { id: modelId },
        select: { name: true, workspace: { select: { id: true, name: true } } },
      });
      if (!model?.workspace) return;
      const now = new Date();
      await this.notifications.enqueueDiscrete({
        workspaceId: model.workspace.id,
        modelId,
        modelName: model.name,
        workspaceName: model.workspace.name,
        axis: 'DEPLOY',
        event,
        severity: event === 'PREFLIGHT_FAILED' ? 'CRITICAL' : 'INFO',
        // The wire code stays PREFLIGHT_FAILED (persisted on events and
        // channel subscriptions); only the wording a user reads changes.
        title: notificationHeadline({ kind: event, modelName: model.name })
          .headline,
        detail,
        rawDetailSuffix,
        at: now,
        eventKeySeed: `${event}:${now.getTime()}`,
      });
    } catch (err) {
      this.log.warn(
        `notifyDeployEvent(${event}) failed for model ${modelId}: ${(err as Error).message}`,
      );
    }
  }

  // ── access ───────────────────────────────────────────────────────────────

  /** Editor-level — same rule every other mutating Model route applies.
   *  Mirrors `PredictionJobAuthorizedService.assertModelAccess` — a fourth
   *  copy following the established convention rather than a new shared
   *  helper for four call sites. */
  private async assertModelAccess(
    modelId: string,
    user: Auth.UserPayload,
    // 'edit' (default) is every mutating route: OWNER/STAFF only.
    // 'monitoring-read' is a read a VIEWER may make once an OWNER granted
    // MONITORING_VIEW. Never pass it from a route that changes anything.
    access: 'edit' | 'monitoring-read' = 'edit',
  ) {
    const model = await this.prisma.model.findUnique({
      where: { id: modelId },
      select: { id: true, workspaceId: true, name: true },
    });
    if (!model) {
      throw new AppException({
        statusCode: 404,
        message: 'Model not found',
        type: 'ERROR',
      });
    }
    if (user.role === 'ADMIN') return model;

    const workspace = await this.prisma.workspace.findFirst({
      where: { id: model.workspaceId, ownerId: user.id },
      select: { id: true },
    });
    if (workspace) return model;
    const member = await this.prisma.workspaceMember.findFirst({
      where: { workspaceId: model.workspaceId, userId: user.id },
    });
    const allowed =
      access === 'monitoring-read'
        ? canReadWithGrant(member, 'MONITORING_VIEW')
        : !!member && member.role !== 'VIEWER';
    if (!allowed) {
      throw new AppException({
        statusCode: 403,
        message:
          access === 'monitoring-read'
            ? 'Forbidden: monitoring access required'
            : 'Forbidden: editor access required',
        type: 'ERROR',
      });
    }
    return model;
  }

  // ── schedule ─────────────────────────────────────────────────────────────

  /**
   * MODEL-SERVE-013-T01. The data sources this model may be bound to, BY
   * NAME, resolved server-side.
   *
   * SERVER-SIDE ON PURPOSE. `DataSource` is owned per USER (`createdById`)
   * and the client's own list endpoint filters on exactly that — so an
   * id -> name join done in the browser renders "unknown" for every source
   * a teammate created. The caller has already passed `assertModelAccess`,
   * so this reads the rows by id WITHOUT the ownership filter, and returns
   * only `name`/`type`/`status`: `host`, `username` and the ciphertext are
   * connection material for a row the viewer may not own and never leave
   * here.
   *
   * CANDIDATES COME FROM THE PINNED VERSION'S DATASET, never
   * `Model.datasetId` — the same D8 rule `putScheduleService` documents on
   * itself and validates the write against, or this surface would offer a
   * choice the write would then refuse.
   *
   * NEVER THROWS. It is a read on a settings surface: a model with no
   * PRODUCTION version, or whose dataset is gone, simply has no candidates
   * — a state to RENDER, not an error to raise.
   */
  private async resolveScheduleSources(
    modelId: string,
    currentSourceId: string | null,
    currentFetchConfig: unknown,
  ): Promise<{
    currentSource: ScheduleSourceRef | null;
    sourceCandidates: ScheduleSourceRef[];
    liveSource: LiveSourceOverrideInfo;
  }> {
    const version = await this.prisma.modelVersion.findFirst({
      where: { modelId, stage: 'PRODUCTION' },
      select: { sourceDatasetId: true },
    });
    const dataset = version
      ? await this.prisma.dataset.findUnique({
          where: { id: version.sourceDatasetId },
          select: { sourceIds: true },
        })
      : null;

    const candidateIds = dataset?.sourceIds ?? [];
    const ids = Array.from(
      new Set(
        currentSourceId ? [...candidateIds, currentSourceId] : candidateIds,
      ),
    );
    const rows = ids.length
      ? await this.prisma.dataSource.findMany({
          where: { id: { in: ids } },
          select: { id: true, name: true, type: true, status: true },
        })
      : [];
    const byId = new Map(rows.map((r) => [r.id, r]));

    // Ordered by the dataset's own `sourceIds` so the picker lists them the
    // way the dataset records them, not the way the database returned them.
    const sourceCandidates: ScheduleSourceRef[] = candidateIds
      .map((id) => byId.get(id))
      .filter((r): r is NonNullable<typeof r> => !!r)
      .map((r) => ({ id: r.id, name: r.name, type: r.type, status: r.status }));

    let currentSource: ScheduleSourceRef | null = null;
    if (currentSourceId) {
      const row = byId.get(currentSourceId);
      currentSource = row
        ? { id: row.id, name: row.name, type: row.type, status: row.status }
        : // The bound row is GONE. Reported as its own status rather than as
          // null: "this model fetches from something that no longer exists"
          // is a fault an operator repairs by relinking, and collapsing it
          // into "no source" would hide it.
          { id: currentSourceId, name: null, type: null, status: 'missing' };
    }

    // MODEL-SERVE-037-T02. Override only where the dataset offers nothing
    // the scheduler can read; the columns cost a manifest + spec read, so
    // they are fetched only then. A failed read is rendered, never thrown.
    const required =
      !!dataset &&
      !sourceCandidates.some((c) =>
        SCHEDULABLE_SOURCE_TYPES.includes(c.type ?? ''),
      );
    let columns: string[] | null = null;
    let target: string | null = null;
    if (required) {
      try {
        const res =
          await this.inputStatus.resolveOverrideColumnsService(modelId);
        columns = res.baseTags;
        target = res.targetY;
      } catch (err) {
        this.log.warn(
          `override columns unavailable for model ${modelId}: ${(err as Error).message}`,
        );
      }
    }

    return {
      currentSource,
      sourceCandidates,
      liveSource: {
        required,
        columns,
        target,
        current: readLiveSourceOverride(currentFetchConfig),
      },
    };
  }

  async getScheduleService(modelId: string, user: Auth.UserPayload) {
    await this.assertModelAccess(modelId, user, 'monitoring-read');
    const schedule = await this.prisma.inferenceSchedule.findUnique({
      where: { modelId },
    });
    // On BOTH branches below, so the response shape never depends on whether
    // a schedule row exists — a client that had to test for the key's
    // presence would be reading "never deployed" from the wrong signal.
    const { currentSource, sourceCandidates, liveSource } =
      await this.resolveScheduleSources(
        modelId,
        schedule?.sourceId ?? null,
        schedule?.fetchConfig ?? null,
      );
    return {
      statusCode: 200,
      message: 'Schedule',
      type: 'SUCCESS' as const,
      data: schedule
        ? {
            enabled: schedule.enabled,
            cadenceMinutes: schedule.cadenceMinutes,
            lagMinutes: schedule.lagMinutes,
            sourceId: schedule.sourceId,
            currentSource,
            sourceCandidates,
            liveSource,
            autoRetrain: schedule.autoRetrain,
            warnSd: schedule.warnSd,
            criticalSd: schedule.criticalSd,
            driftMonitor: schedule.driftMonitor,
            // MODEL-SERVE-001-T28. Echoed so a settings surface can read
            // back what it wrote. API-settable today with no editor yet —
            // see this task's own ledger note.
            missingPctWarn: schedule.missingPctWarn,
            missingPctAlert: schedule.missingPctAlert,
            skipStreakAlert: schedule.skipStreakAlert,
            frozenWindows: schedule.frozenWindows,
            frozenTolerancePct: schedule.frozenTolerancePct,
          }
        : {
            enabled: false,
            cadenceMinutes: null,
            lagMinutes: null,
            sourceId: null,
            // MODEL-SERVE-013-T01. `currentSource` is null here BY
            // CONSTRUCTION: `InferenceSchedule.sourceId` is required with no
            // default, so a model with no row has never been bound to a
            // source at all. `sourceCandidates` can still be non-empty — the
            // model may have a PRODUCTION version whose dataset names
            // sources — and the client renders those read-only rather than
            // offering a relink there is nothing to relink.
            currentSource,
            sourceCandidates,
            liveSource,
            // MODEL-SERVE-006-T09. Defaults mirror the wizard atoms' own
            // defaults (store/model-pipeline.ts) exactly, so a model with
            // no schedule row yet shows the SAME starting values the
            // wizard itself would — never a second, silently different
            // default.
            autoRetrain: false,
            warnSd: 2,
            criticalSd: 3.0,
            driftMonitor: false,
            // T28, the SAME defaults the schema and the merge above use —
            // never a second, silently different set.
            missingPctWarn: 5,
            missingPctAlert: 20,
            skipStreakAlert: 3,
            frozenWindows: 3,
            frozenTolerancePct: 0,
          },
    };
  }

  /**
   * MODEL-SERVE-013-T02. The dataset a relink must validate against — the
   * PRODUCTION version's own `sourceDatasetId`, the same one the enable
   * path resolves and for the same D8 reason. 422, not a silent skip: a
   * model with nothing in production has no binding to change, and saying
   * so is better than accepting a write that would go nowhere.
   */
  private async pinnedSourceDatasetId(modelId: string): Promise<string> {
    const version = await this.prisma.modelVersion.findFirst({
      where: { modelId, stage: 'PRODUCTION' },
      select: { sourceDatasetId: true },
    });
    if (!version) {
      throw new AppException({
        statusCode: 422,
        message: `Model ${modelId} has no PRODUCTION version. Cannot change its data source.`,
        type: 'ERROR',
      });
    }
    return version.sourceDatasetId;
  }

  /**
   * MODEL-SERVE-013-T02. D8's resolution, lifted out of the enable path so
   * the DISABLE path can reuse it verbatim: dataset -> sourceId -> that
   * source's recorded fetch config. Every refusal below is the one the
   * enable path already raised, with its status code and wording unchanged
   * — `models/[id]/page.tsx` prints these strings to the operator.
   *
   * `allowSingleSourceFallback` IS THE WHOLE REASON THIS TAKES AN OPTION.
   * On enable, a request that names no source and whose dataset has exactly
   * one is resolved to that one — the wizard has always relied on it. On a
   * RELINK of a stopped schedule that same fallback would be wrong twice
   * over: a request with no `sourceId` is not asking to change anything,
   * and silently binding "the only source" would turn every plain stop into
   * a write. The disable path therefore calls this ONLY when a `sourceId`
   * was actually sent, and with the fallback off.
   */
  private async resolveSourceBinding(
    sourceDatasetId: string,
    requestedSourceId: string | undefined,
    opts: { allowSingleSourceFallback: boolean },
    // `SourceBinding.fetchConfig` is the Prisma WRITE type, not a bare
    // record: it goes straight into `InferenceSchedule.fetchConfig` on both
    // the enable and the relink path.
  ): Promise<SourceBinding> {
    const dataset = await this.prisma.dataset.findUnique({
      where: { id: sourceDatasetId },
      select: { sourceIds: true, pipelineConfig: true },
    });
    if (!dataset) {
      throw new AppException({
        statusCode: 404,
        message: `Source dataset ${sourceDatasetId} not found.`,
        type: 'ERROR',
      });
    }

    // D8: resolved off the PINNED version's own source dataset, never
    // Model.datasetId — live-verified those two can differ.
    let sourceId = requestedSourceId;
    if (!sourceId) {
      if (!opts.allowSingleSourceFallback || dataset.sourceIds.length !== 1) {
        throw new AppException({
          statusCode: 422,
          message: `This dataset has ${dataset.sourceIds.length} source(s) — sourceId is required.`,
          type: 'ERROR',
        });
      }
      sourceId = dataset.sourceIds[0];
    } else if (!dataset.sourceIds.includes(sourceId)) {
      throw new AppException({
        statusCode: 422,
        message: `sourceId ${sourceId} is not one of this dataset's sources.`,
        type: 'ERROR',
      });
    }

    const pipelineConfig = this.asRecord(dataset.pipelineConfig);
    const sourceFetchConfigs = this.asRecord(pipelineConfig.sourceFetchConfigs);
    const rawFetchConfig = sourceFetchConfigs[sourceId];
    if (!rawFetchConfig) {
      throw new AppException({
        statusCode: 422,
        message: `No fetch config recorded for source ${sourceId} on this dataset.`,
        type: 'ERROR',
      });
    }
    const rawFetchConfigRecord = this.asRecord(rawFetchConfig);
    return {
      sourceId,
      rawFetchConfigRecord,
      columnTagMap: {},
      fetchConfig: {
        ...rawFetchConfigRecord,
        baseTags: Array.isArray(pipelineConfig.baseTags)
          ? pipelineConfig.baseTags
          : [],
      },
    };
  }

  /**
   * MODEL-SERVE-037-T02. Bind a PI source the dataset never named, for a
   * model whose dataset has no schedulable source (a CSV upload).
   *
   * Refused unless EVERY dataset source is unschedulable — a dataset that
   * already reads PI or SQL binds through `resolveSourceBinding`, whose
   * fetch settings are the ones the model was trained on.
   *
   * WORKSPACE-SCOPED, not just user-readable: the scheduler fetches with the
   * source creator's stored credentials and every member of the model's
   * workspace sees the result, so only a source SHARED INTO THE MODEL'S
   * WORKSPACE qualifies — a private one and one shared elsewhere are both
   * refused (user decision 2026-10-21).
   */
  private async resolveOverrideBinding(
    model: { id: string; workspaceId: string },
    sourceDatasetId: string,
    live: LiveSourceInput,
    user: Auth.UserPayload,
  ): Promise<SourceBinding> {
    const dataset = await this.prisma.dataset.findUnique({
      where: { id: sourceDatasetId },
      select: { sourceIds: true },
    });
    if (!dataset) {
      throw new AppException({
        statusCode: 404,
        message: `Source dataset ${sourceDatasetId} not found.`,
        type: 'ERROR',
      });
    }
    if (await this.hasSchedulableSource(dataset.sourceIds)) {
      throw new AppException({
        statusCode: 422,
        message:
          "This model's dataset already has a PI or SQL source — bind one " +
          'of those instead of a live source override.',
        type: 'ERROR',
      });
    }

    const source = await this.prisma.dataSource.findFirst({
      where: { id: live.sourceId, ...dataSourceAccessWhere(user.id) },
      select: { id: true, type: true, workspaceId: true },
    });
    if (!source) {
      throw new AppException({
        statusCode: 404,
        message: `Data source ${live.sourceId} not found.`,
        type: 'ERROR',
      });
    }
    // PI only for now; SQL is MODEL-SERVE-037-T07.
    if (source.type !== 'aveva') {
      throw new AppException({
        statusCode: 422,
        message: `A live source override must be a PI source (this one is "${source.type}").`,
        type: 'ERROR',
      });
    }
    if (source.workspaceId !== model.workspaceId) {
      throw new AppException({
        statusCode: 422,
        message:
          "A live source override must be a PI source shared with this model's workspace.",
        type: 'ERROR',
      });
    }

    const check = await this.checkOverrideMap(model.id, live.columnTagMap);
    if (!check.ok) {
      throw new AppException({
        statusCode: 422,
        message: check.reason,
        type: 'ERROR',
      });
    }

    const fetchConfig = buildOverrideFetchConfig(live, check.columnTagMap);
    return {
      sourceId: source.id,
      fetchConfig,
      rawFetchConfigRecord: fetchConfig,
      columnTagMap: check.columnTagMap,
    };
  }

  private async hasSchedulableSource(sourceIds: string[]): Promise<boolean> {
    if (sourceIds.length === 0) return false;
    const rows = await this.prisma.dataSource.findMany({
      where: { id: { in: sourceIds } },
      select: { type: true },
    });
    return rows.some((r) => SCHEDULABLE_SOURCE_TYPES.includes(r.type));
  }

  /** The map against the CURRENT PRODUCTION version's base tags; the
   *  target is optional (only the truth join reads it). */
  private async checkOverrideMap(
    modelId: string,
    columnTagMap: Record<string, string>,
  ) {
    const { baseTags, targetY } =
      await this.inputStatus.resolveOverrideColumnsService(modelId);
    return checkColumnTagMap(
      baseTags,
      targetY && !baseTags.includes(targetY) ? [targetY] : [],
      columnTagMap,
    );
  }

  /**
   * MODEL-SERVE-037-T02. A kept override is re-checked against the version
   * in PRODUCTION NOW — promotion never rebinds the schedule. A version
   * trained on a PI/SQL dataset drops the override (null: bind from the
   * dataset as usual); a version whose inputs the stored map no longer
   * covers is refused, or every window would fail hourly with nothing
   * probing (a running schedule skips preflight).
   */
  private async revalidateKeptOverride(
    modelId: string,
    sourceDatasetId: string,
    kept: SourceBinding,
  ): Promise<SourceBinding | null> {
    const dataset = await this.prisma.dataset.findUnique({
      where: { id: sourceDatasetId },
      select: { sourceIds: true },
    });
    if (dataset && (await this.hasSchedulableSource(dataset.sourceIds))) {
      return null;
    }
    const check = await this.checkOverrideMap(modelId, kept.columnTagMap);
    if (!check.ok) {
      throw new AppException({
        statusCode: 422,
        message:
          "The live source mapping no longer matches this model's inputs " +
          `(${check.reason}) Remap the data source in Edit.`,
        type: 'ERROR',
      });
    }
    return kept;
  }

  /**
   * MODEL-SERVE-037-T02. An override binding is STICKY. Every enable call —
   * including a settings-only update on a running schedule — re-resolves
   * the binding from the dataset, and for an override model that would be
   * the CSV source: preflight does not run on a running schedule, so
   * nothing would stop every later window failing. A request that brings no
   * new binding (no `liveSource`, and no `sourceId` or the same one) keeps
   * the stored override untouched.
   */
  private keptOverrideBinding(
    existing: { sourceId: string; fetchConfig: unknown } | null,
    dto: PutInferenceScheduleDto,
  ): SourceBinding | null {
    if (!existing || dto.liveSource) return null;
    if (dto.sourceId !== undefined && dto.sourceId !== existing.sourceId) {
      return null;
    }
    const override = readLiveSourceOverride(existing.fetchConfig);
    if (!override) return null;
    const record = this.asRecord(existing.fetchConfig);
    return {
      sourceId: existing.sourceId,
      fetchConfig: record as PrismaTypes.InputJsonObject,
      rawFetchConfigRecord: record,
      columnTagMap: override.columnTagMap,
    };
  }

  /**
   * MODEL-SERVE-006-T09 (partial). D5: a schedule whose model needs the
   * target to build its own features cannot be scheduled at all — refused
   * HERE, at enable time, rather than per window, or a demoted model would
   * mint one SKIPPED row per cadence forever and the staleness alarm would
   * have to reason about a permanently-quiet schedule as if it were a
   * legitimate one.
   */
  async putScheduleService(
    modelId: string,
    dto: PutInferenceScheduleDto,
    user: Auth.UserPayload,
  ) {
    const model = await this.assertModelAccess(modelId, user);

    if (!dto.enabled) {
      /**
       * MODEL-SERVE-013-T02. A RELINK of a stopped schedule. Until this
       * task a `sourceId` arriving with `enabled: false` was silently
       * dropped by the early return below, so the only way to change a
       * model's data source was to start it — which is exactly what an
       * operator repointing a stopped model does not want to do.
       *
       * ONLY when a `sourceId` was actually sent, and with the
       * single-source fallback OFF: a plain stop must keep writing nothing
       * but `enabled: false`.
       *
       * NO PREFLIGHT, and no `preflightAt/Ok/Reason` write. T25's rule is
       * that those three record a probe that actually ran; a relink of a
       * stopped schedule probes nothing, and carrying the previous
       * enable's verdict forward — or clearing it — would both be claims
       * this call cannot make. The next Start probes, as it always did.
       */
      const wantsRelink =
        dto.sourceId !== undefined || dto.liveSource !== undefined;
      const existing = wantsRelink
        ? await this.prisma.inferenceSchedule.findUnique({
            where: { modelId },
            select: { cadenceMinutes: true },
          })
        : null;
      // `updateMany` below is a no-op without a row, so resolving a binding
      // for a model that was never deployed would refuse a request that
      // could not have written anything anyway.
      const relink = !existing
        ? null
        : dto.liveSource
          ? await this.resolveOverrideBinding(
              model,
              await this.pinnedSourceDatasetId(modelId),
              dto.liveSource,
              user,
            )
          : dto.sourceId !== undefined
            ? await this.resolveSourceBinding(
                await this.pinnedSourceDatasetId(modelId),
                dto.sourceId,
                { allowSingleSourceFallback: false },
              )
            : null;
      // MODEL-SERVE-037-T05. A model trained on a CSV upload can never be
      // started until it has a live source, and it can never get one through
      // Start (T01 refuses it). So binding an override on a model that was
      // never deployed CREATES the schedule row, STOPPED: nothing runs, no
      // preflight is recorded, and the next Start probes the mapped tags and
      // keeps this binding (`keptOverrideBinding`).
      if (!existing && dto.liveSource) {
        const binding = await this.resolveOverrideBinding(
          model,
          await this.pinnedSourceDatasetId(modelId),
          dto.liveSource,
          user,
        );
        const cadenceMinutes = env.INFERENCE_DEFAULT_CADENCE_MINUTES;
        await this.prisma.inferenceSchedule.create({
          data: {
            modelId,
            enabled: false,
            cadenceMinutes,
            lagMinutes: env.INFERENCE_DEFAULT_LAG_MINUTES,
            minRows:
              deriveMinRows(cadenceMinutes, dto.liveSource.intervalTime) ??
              env.INFERENCE_MIN_ROWS,
            sourceId: binding.sourceId,
            fetchConfig: binding.fetchConfig,
            createdById: user.id,
          },
        });
        return {
          statusCode: 200,
          message: `Live data source set to ${binding.sourceId}; the model is not started.`,
          type: 'SUCCESS' as const,
        };
      }
      // T14: `minRows` is DERIVED from the fetch config's own
      // `intervalTime`, so a new fetchConfig must bring a freshly derived
      // floor with it. Leaving the old number beside a new source is
      // precisely the stale-derived state that rule exists to prevent.
      const relinkMinRows = relink
        ? (deriveMinRows(
            existing!.cadenceMinutes,
            typeof relink.rawFetchConfigRecord.intervalTime === 'string'
              ? relink.rawFetchConfigRecord.intervalTime
              : undefined,
          ) ?? env.INFERENCE_MIN_ROWS)
        : null;

      // MODEL-SERVE-001-T20. Disabling only stopped FUTURE dispatch (T19's
      // own fix scopes dispatchDue's claim to enabled schedules) — it left
      // whatever was already PENDING sitting there forever, permanently
      // inflating gapCount and, on re-enable, dispatching newest-first
      // ahead of nothing since the token is re-minted at spawn time, not
      // checked for staleness. CANCELED only, never RUNNING: a spawned
      // container is already in flight and stays owned by the reconcile
      // sweep. One transaction so a disable can never record as having
      // happened while its queued rows are left stranded PENDING.
      // Only a schedule that WAS running is a "stop": a relink of one that
      // is already stopped is not.
      const prior = await this.prisma.inferenceSchedule.findUnique({
        where: { modelId },
        select: { enabled: true },
      });
      const [, canceled] = await this.prisma.$transaction([
        this.prisma.inferenceSchedule.updateMany({
          where: { modelId },
          data: {
            enabled: false,
            ...(relink && {
              sourceId: relink.sourceId,
              fetchConfig: relink.fetchConfig,
              minRows: relinkMinRows!,
            }),
          },
        }),
        this.prisma.inferenceWindow.updateMany({
          where: { modelId, status: 'PENDING' },
          data: {
            status: 'CANCELED',
            failureReason:
              'Schedule stopped before this window was dispatched.',
            finishedAt: new Date(),
            tokenExpiresAt: new Date(0),
          },
        }),
        // The workspace log, in the same transaction as the stop.
        ...(prior?.enabled
          ? [
              logEntry(this.prisma, {
                workspaceId: model.workspaceId,
                userId: user.id,
                action: 'MODEL_STOPPED' as const,
                details: { subject: model.name },
              }),
            ]
          : []),
      ]);
      // MODEL-SERVE-022. Best-effort, after the durable disable above —
      // ON->OFF is one of the two DEPLOY-axis transitions this feature
      // covers straight from the write site (D08).
      void this.notifyDeployEvent(
        modelId,
        'MODEL_STOPPED',
        'running -> stopped',
      );
      return {
        statusCode: 200,
        message: `Schedule disabled (${canceled.count} queued window(s) canceled)${
          relink ? `; data source set to ${relink.sourceId}` : ''
        }`,
        type: 'SUCCESS' as const,
      };
    }

    const version = await this.prisma.modelVersion.findFirst({
      where: { modelId, stage: 'PRODUCTION' },
      select: { id: true, sourceDatasetId: true },
    });
    if (!version) {
      throw new AppException({
        statusCode: 422,
        message: `Model ${modelId} has no PRODUCTION version. Cannot enable a schedule.`,
        type: 'ERROR',
      });
    }

    const descriptorResult =
      await this.descriptor.getDescriptorByVersionIdService(version.id);
    const d = descriptorResult.data;
    if (d.derivedFromTarget.length > 0) {
      throw new AppException({
        statusCode: 422,
        message:
          'This model derives feature(s) from the target, which arrives ' +
          'far later than a scheduled window — every window would be ' +
          'refused. Cannot schedule.',
        type: 'ERROR',
      });
    }
    if (d.targetScaled) {
      throw new AppException({
        statusCode: 422,
        message:
          'The target is scaled with no recorded inverse transform — ' +
          'cannot schedule.',
        type: 'ERROR',
      });
    }
    if (!d.featureColumns || d.featureColumns.length === 0) {
      throw new AppException({
        statusCode: 422,
        message: 'No recorded feature_columns — cannot schedule.',
        type: 'ERROR',
      });
    }

    const stored = await this.prisma.inferenceSchedule.findUnique({
      where: { modelId },
      select: { sourceId: true, fetchConfig: true },
    });
    const kept = this.keptOverrideBinding(stored, dto);
    const { sourceId, fetchConfig, rawFetchConfigRecord, columnTagMap } =
      dto.liveSource
        ? await this.resolveOverrideBinding(
            model,
            version.sourceDatasetId,
            dto.liveSource,
            user,
          )
        : ((kept &&
            (await this.revalidateKeptOverride(
              modelId,
              version.sourceDatasetId,
              kept,
            ))) ??
          (await this.resolveSourceBinding(
            version.sourceDatasetId,
            dto.sourceId,
            // The ENABLE path, and the only caller allowed the fallback —
            // see the helper's own doc for why the disable path is not.
            { allowSingleSourceFallback: true },
          )));

    const cadenceMinutes =
      dto.cadenceMinutes ?? env.INFERENCE_DEFAULT_CADENCE_MINUTES;
    const lagMinutes = dto.lagMinutes ?? env.INFERENCE_DEFAULT_LAG_MINUTES;

    // MODEL-SERVE-001-T14. Per-schedule "too few usable rows -> SKIPPED"
    // floor, replacing the GLOBAL env.INFERENCE_MIN_ROWS every schedule was
    // evaluated against before this task — that constant assumes a
    // 1-minute sampling interval, which is wrong for any schedule fetching
    // at a different one. Recomputed on EVERY enable/update, unconditionally
    // (never merged against `existing`, unlike autoRetrain/warnSd/etc.
    // above): `fetchConfig`/`sourceId` are themselves always freshly
    // resolved from the dataset's CURRENT pipelineConfig on every call, so
    // a derived-from-fetchConfig value must track that same freshness, not
    // freeze at whatever interval happened to be recorded the first time
    // the schedule was enabled. `deriveMinRows` returns null — never a
    // wrong guess — for a non-PI source (no `intervalTime` concept at all)
    // or an unparseable one, in which case this falls back to the exact
    // same global default every schedule already used, never a fabricated
    // per-schedule number.
    const intervalTime =
      typeof rawFetchConfigRecord.intervalTime === 'string'
        ? rawFetchConfigRecord.intervalTime
        : undefined;
    const minRows =
      deriveMinRows(cadenceMinutes, intervalTime) ?? env.INFERENCE_MIN_ROWS;

    // MODEL-SERVE-006-T09. The wizard's five deploy fields, under their own
    // names — merged against the EXISTING row (not the request alone), so
    // a partial update (e.g. only flipping driftMonitor) does not silently
    // reset the other four to their defaults.
    const existing = await this.prisma.inferenceSchedule.findUnique({
      where: { modelId },
      select: {
        enabled: true,
        autoRetrain: true,
        warnSd: true,
        criticalSd: true,
        driftMonitor: true,
        truthLagMinutes: true,
        truthToleranceMinutes: true,
        truthHorizonHours: true,
        missingPctWarn: true,
        missingPctAlert: true,
        skipStreakAlert: true,
        frozenWindows: true,
        frozenTolerancePct: true,
      },
    });
    const autoRetrain = dto.autoRetrain ?? existing?.autoRetrain ?? false;
    const warnSd = dto.warnSd ?? existing?.warnSd ?? 2;
    const criticalSd = dto.criticalSd ?? existing?.criticalSd ?? 3.0;
    const driftMonitor = dto.driftMonitor ?? existing?.driftMonitor ?? false;
    // MODEL-SERVE-005-T03, merged the same way and for the same reason: a
    // partial update flipping one field must not reset the ground-truth
    // settings to their defaults behind the caller's back.
    const truthLagMinutes =
      dto.truthLagMinutes ?? existing?.truthLagMinutes ?? 1440;
    const truthToleranceMinutes =
      dto.truthToleranceMinutes ?? existing?.truthToleranceMinutes ?? 30;
    const truthHorizonHours =
      dto.truthHorizonHours ?? existing?.truthHorizonHours ?? 168;
    // MODEL-SERVE-001-T28, merged the same way and for the same reason: a
    // partial update flipping one band must not reset the other four behind
    // the caller's back.
    const missingPctWarn = dto.missingPctWarn ?? existing?.missingPctWarn ?? 5;
    const missingPctAlert =
      dto.missingPctAlert ?? existing?.missingPctAlert ?? 20;
    const skipStreakAlert =
      dto.skipStreakAlert ?? existing?.skipStreakAlert ?? 3;
    const frozenWindows = dto.frozenWindows ?? existing?.frozenWindows ?? 3;
    const frozenTolerancePct =
      dto.frozenTolerancePct ?? existing?.frozenTolerancePct ?? 0;
    // The DTO's own refine only catches both-in-one-request; a partial
    // update naming just one of the pair against an existing row that
    // would put them out of order must be caught here, against the FINAL
    // merged state.
    if (warnSd >= criticalSd) {
      throw new AppException({
        statusCode: 422,
        message: `warnSd (${warnSd}) must be less than criticalSd (${criticalSd}).`,
        type: 'ERROR',
      });
    }
    // T28, the same check against the same MERGED state, for the same reason.
    if (missingPctWarn >= missingPctAlert) {
      throw new AppException({
        statusCode: 422,
        message: `missingPctWarn (${missingPctWarn}) must be less than missingPctAlert (${missingPctAlert}).`,
        type: 'ERROR',
      });
    }

    const wasEnabled = existing?.enabled ?? false;

    // MODEL-SERVE-001-T25. THE NINTH ENABLE-TIME REFUSAL, and the first that
    // asks the outside world a question instead of reading recorded state.
    //
    // THE MEASURED SYMPTOM: T19 read TM2's live rows and found 70 FAILED
    // windows, every one reading "Materialize failed: Could not read the
    // source...", and NOT ONE of them ever spawned a container — the raise
    // happens before runner.spawn. The source was unreachable when someone
    // pressed Start and nothing asked.
    //
    // WHY A REFUSAL AND NOT AN AUTO-HALT: this does NOT reverse T19's
    // "status only, no backoff, no circuit breaker" decision. That decision
    // refused to auto-PAUSE a schedule already running; this refuses the
    // press that starts one. Different boundary, and the failure class
    // behind T19's decision (PI resolving NXDOMAIN for a period) is exactly
    // why a refusal the operator can retry is safe where an auto-disable was
    // not. Rejected alternatives, both recorded on T25: enable-then-auto-halt
    // (needs halt semantics and a re-enable path nobody asked for), and
    // insert-but-do-not-dispatch (leaves PENDING rows whose policy T20 has
    // not settled).
    //
    // ORDER MATTERS AND IS NOT INCIDENTAL: the evidence write happens FIRST
    // and the throw second, so a failed probe never reaches the `upsert`
    // below. There is therefore no window in which a schedule is enabled
    // while its own preflight says it should not be — and no transaction
    // spanning a throw. The evidence row is written with `update`, not
    // `upsert`: a first enable that fails preflight must leave NO schedule
    // row at all, or T20's sweep and `deriveDeployStatuses` both inherit a
    // disabled ghost that no operator created.
    // SCOPED TO THE OFF -> ON TRANSITION, exactly like stampDeployed below,
    // and this is load-bearing rather than tidy. This same method serves a
    // PARTIAL SETTINGS UPDATE on an already-running schedule (that is what
    // T09's merge logic above exists for). Probing on those calls would mean:
    // operator nudges warnSd, PI blips for thirty seconds, the
    // update is refused AND `preflightOk: false` is written to a row that
    // stays `enabled: true` and whose windows keep succeeding — pinning a
    // demonstrably working model to Failed forever, since only a later
    // successful enable would clear it.
    //
    // That is the "deployStatus asserts something untrue" defect T12's module
    // was built to remove, re-introduced through a new field. It also crosses
    // the line T25's own openDecision drew: refusing the press that STARTS a
    // schedule is in scope, condemning one that is already RUNNING is the
    // auto-pause T19 decided against.
    const preflight = wasEnabled
      ? { ok: null, reason: null }
      : await this.inputStatus.preflightSourceService(
          modelId,
          user,
          sourceId,
          columnTagMap,
        );
    if (preflight.ok === false) {
      // No `if (existing)` guard needed: this branch is unreachable when
      // `wasEnabled`, and a first enable's refusal must leave NO row behind
      // for T20's sweep or deriveDeployStatuses to inherit.
      if (existing) {
        await this.prisma.inferenceSchedule.update({
          where: { modelId },
          data: {
            preflightAt: new Date(),
            preflightOk: false,
            preflightReason: preflight.reason,
          },
        });
      }
      this.log.warn(
        `preflight refused enable for model ${modelId} via source ${sourceId}: ${preflight.reason}`,
      );
      // MODEL-SERVE-022. Keyed by modelId, not scheduleId — on a FIRST
      // enable `existing` is null and no row is written above (T25's own
      // rule), so a schedule id is not always available here. Enqueued
      // BEFORE the throw below (best-effort; never blocks or reverses the
      // refusal).
      void this.notifyDeployEvent(
        modelId,
        'PREFLIGHT_FAILED',
        'running -> error (deploy failed)',
        // Tags one per line when there are any (Teams / e-mail / bell draw
        // them as a list); the flat sentence otherwise.
        preflight.reasonParts && preflight.reasonParts.tags.length > 0
          ? writeTagBlock(
              preflight.reasonParts.lead,
              preflight.reasonParts.tags,
              preflight.reasonParts.tail,
            )
          : preflight.reason,
      );
      throw new AppException({
        statusCode: 422,
        // The connector's OWN TEXT, verbatim. V09 exists precisely because a
        // guessed category sent a reader to audit a config that was already
        // correct. Redaction is the READ boundary's job (see getStatusService)
        // — never here, or the server log loses the evidence too.
        message: `Cannot start: ${preflight.reason}`,
        type: 'ERROR',
      });
    }

    // The upsert and its workspace-log row commit together: a start (or a
    // settings change on a running schedule) is on the record or did not happen.
    const upsertSchedule = this.prisma.inferenceSchedule.upsert({
      where: { modelId },
      create: {
        modelId,
        enabled: true,
        cadenceMinutes,
        lagMinutes,
        minRows,
        sourceId,
        fetchConfig,
        autoRetrain,
        warnSd,
        criticalSd,
        driftMonitor,
        truthLagMinutes,
        truthToleranceMinutes,
        truthHorizonHours,
        missingPctWarn,
        missingPctAlert,
        skipStreakAlert,
        frozenWindows,
        frozenTolerancePct,
        // T25. Recorded on every enable, never merged from `existing` like
        // the settings fields above: this is an OBSERVATION with a time on
        // it, not a preference. Carrying a previous enable's verdict forward
        // would be asserting a probe that this press did not run. `ok: null`
        // (a non-PI source) is stored as null, which the deploy classifier
        // reads as not-probed rather than as a pass.
        preflightAt: new Date(),
        preflightOk: preflight.ok,
        preflightReason: preflight.reason,
        // MODEL-SERVE-042. A first enable IS an OFF -> ON edge.
        enabledAt: new Date(),
        createdById: user.id,
      },
      update: {
        enabled: true,
        ...(dto.cadenceMinutes !== undefined && { cadenceMinutes }),
        ...(dto.lagMinutes !== undefined && { lagMinutes }),
        // T14: unconditional, unlike cadenceMinutes/lagMinutes above — see
        // this value's own doc comment for why it must always track the
        // current fetchConfig rather than survive as a stale partial-update
        // holdover.
        minRows,
        sourceId,
        fetchConfig,
        autoRetrain,
        warnSd,
        criticalSd,
        driftMonitor,
        truthLagMinutes,
        truthToleranceMinutes,
        truthHorizonHours,
        missingPctWarn,
        missingPctAlert,
        skipStreakAlert,
        frozenWindows,
        frozenTolerancePct,
        // T25. Written ONLY on a real OFF -> ON enable, which is the only
        // call that actually probed. A settings-only update omits all three
        // and keeps the row's existing observation — overwriting them with a
        // probe that never ran would fabricate evidence, and overwriting them
        // with `null` would drop a live schedule back to "not probed" and
        // read as initializing.
        ...(wasEnabled
          ? {}
          : {
              preflightAt: new Date(),
              preflightOk: preflight.ok,
              preflightReason: preflight.reason,
              // MODEL-SERVE-042. Same edge, same reason: the scheduler starts
              // hourly windows here, not at the 48 h horizon. A settings
              // tweak on a running schedule must not move it, and a
              // Stop -> Start does — a stopped period is not auto-scored.
              enabledAt: new Date(),
            }),
      },
    });
    await this.prisma.$transaction([
      upsertSchedule,
      logEntry(this.prisma, {
        workspaceId: model.workspaceId,
        userId: user.id,
        action: wasEnabled ? 'MODEL_UPDATED' : 'MODEL_STARTED',
        details: {
          subject: model.name,
          ...(wasEnabled ? { detail: '(monitoring settings)' } : {}),
        },
      }),
    ]);

    // MODEL-SERVE-006-T12. Provenance only — WHO turned this on and WHEN,
    // displayed on the model detail page and the models table
    // (deployedBy/deployedAt). Stamped only on the OFF -> ON transition,
    // not on every settings tweak, matching what "deployedAt" means on
    // every existing read site: when deploy STARTED, not when a threshold
    // was last edited.
    if (!wasEnabled) {
      await this.stampDeployed(modelId, user.id);
      // MODEL-SERVE-022. The other OFF->ON DEPLOY-axis event (D08).
      // Best-effort, after the durable enable above.
      void this.notifyDeployEvent(
        modelId,
        'MODEL_STARTED',
        'stopped -> running',
      );
    }

    return {
      statusCode: 200,
      message: 'Schedule enabled',
      type: 'SUCCESS' as const,
      data: {
        cadenceMinutes,
        lagMinutes,
        minRows,
        sourceId,
        autoRetrain,
        warnSd,
        criticalSd,
        driftMonitor,
      },
    };
  }

  /**
   * MODEL-SERVE-006-T12. `Model.data.deployedAt`/`deployedBy` provenance,
   * moved here from the old `updateModel(modelId, {deployStatus:'running'})`
   * write phase-6-deploy.tsx used to make (model.authorized.service.ts's
   * own `deployFields` branch, now removed) — the ENABLING of a schedule is
   * the new "deploy" action, so this is where that provenance belongs.
   * Merges into whatever `Model.data` already holds rather than
   * overwriting it, the same discipline `normalizeData`/`updateModelService`
   * apply to every other field on this JSON blob.
   */
  private async stampDeployed(modelId: string, userId: string): Promise<void> {
    const [model, actor] = await Promise.all([
      this.prisma.model.findUnique({
        where: { id: modelId },
        select: { data: true },
      }),
      this.prisma.user.findUnique({
        where: { id: userId },
        select: { firstName: true, lastName: true },
      }),
    ]);
    const current =
      model?.data &&
      typeof model.data === 'object' &&
      !Array.isArray(model.data)
        ? (model.data as Record<string, unknown>)
        : {};
    const editorName = [actor?.firstName, actor?.lastName]
      .filter(Boolean)
      .join(' ')
      .trim();
    await this.prisma.model.update({
      where: { id: modelId },
      data: {
        data: {
          ...current,
          deployedAt: new Date().toISOString(),
          ...(editorName && { deployedBy: editorName }),
        },
      },
    });
  }

  // ── windows / status / backfill / retry ─────────────────────────────────

  /** T01's own acceptance criterion: "every window is queryable by its own
   *  boundaries, and windows that did not succeed are listable as gaps." */
  async listWindowsService(
    modelId: string,
    query: { status?: string; from?: string; to?: string },
    user: Auth.UserPayload,
  ) {
    await this.assertModelAccess(modelId, user, 'monitoring-read');
    const windows = await this.prisma.inferenceWindow.findMany({
      where: {
        modelId,
        ...(query.status && { status: query.status as never }),
        ...((query.from || query.to) && {
          windowStart: {
            ...(query.from && { gte: new Date(query.from) }),
            ...(query.to && { lt: new Date(query.to) }),
          },
        }),
      },
      orderBy: { windowStart: 'desc' },
      take: 500,
    });
    return {
      statusCode: 200,
      message: 'Inference windows',
      type: 'SUCCESS' as const,
      data: windows,
    };
  }

  /**
   * T10. Derived, no column. STALE when no window has reached SUCCEEDED or
   * SKIPPED within INFERENCE_STALE_AFTER_CADENCES cadences — SKIPPED
   * proves the record is still being written (a quiet plant, not an
   * incident) without ever counting as a live prediction.
   */
  async getStatusService(modelId: string, user: Auth.UserPayload) {
    await this.assertModelAccess(modelId, user, 'monitoring-read');
    const schedule = await this.prisma.inferenceSchedule.findUnique({
      where: { modelId },
    });
    if (!schedule) {
      return {
        statusCode: 200,
        message: 'No schedule',
        type: 'SUCCESS' as const,
        data: {
          enabled: false,
          cadenceMinutes: null,
          lastSucceededAt: null,
          lastTerminalAt: null,
          gapCount: 0,
          staleness: 'OK' as const,
          failing: false,
          lastFailure: null,
          lastSkipped: null,
          deployStatus: classifyDeployStatus({
            enabled: false,
            hasEverSucceeded: false,
            // No schedule row, so nothing was ever probed. Moot while
            // `enabled: false` short-circuits to 'stopped', but passed
            // honestly rather than as a `false` that would read as a
            // failed probe if that guard ever moved.
            preflightOk: null,
          }),
          // MODEL-SERVE-001-T21. No schedule row at all — nothing to
          // evaluate, same OFF this axis reads for driftMonitor: false.
          // T26: `reason` null, because OFF here is "not watching", not a
          // fault — the distinction that axis now has to carry.
          // T29: `frozenColumns` is present-and-empty, never omitted. The
          // client's `health` type requires it, and this no-schedule branch is
          // the most common shape on a fresh workspace — an omission here is a
          // runtime mismatch tsc cannot see through the inferred return type.
          health: {
            status: 'OFF' as const,
            reason: null,
            frozenColumns: [] as string[],
            thresholds: null,
          },
        },
      };
    }

    const lastSucceeded = await this.prisma.inferenceWindow.findFirst({
      where: { modelId, status: { in: ['SUCCEEDED', 'SKIPPED'] } },
      orderBy: { windowStart: 'desc' },
      select: { windowStart: true },
    });
    const lastTerminal = await this.prisma.inferenceWindow.findFirst({
      where: { modelId, status: { in: ['SUCCEEDED', 'SKIPPED', 'FAILED'] } },
      orderBy: { windowStart: 'desc' },
      select: { windowStart: true, status: true },
    });
    // MODEL-SERVE-001-T20: CANCELED excluded, deliberately, even though a
    // cancelled window's windowStart is PERMANENTLY unfillable (by decision:
    // insertDueWindows's own `skipDuplicates` never re-creates it on
    // re-enable — see the enum's own doc comment on schema.prisma). This is
    // "do not count it," not "there is no hole" — a Stop is an operator
    // action, not evidence the schedule failed to produce a reading, so it
    // stays out of the number that drives the staleness/gap story rather
    // than silently reporting a hole that will never be filled.
    const gapCount = await this.prisma.inferenceWindow.count({
      where: {
        modelId,
        status: { notIn: ['SUCCEEDED', 'SKIPPED', 'CANCELED'] },
      },
    });

    const staleness = isStale(
      lastSucceeded?.windowStart ?? null,
      schedule.cadenceMinutes,
      schedule.lagMinutes,
    );

    // `failing`: reported separately so a failing schedule is never
    // laundered as merely stale — the last few terminal windows are ALL
    // FAILED, not merely absent.
    const recentTerminal = await this.prisma.inferenceWindow.findMany({
      where: { modelId, status: { in: ['SUCCEEDED', 'SKIPPED', 'FAILED'] } },
      orderBy: { windowStart: 'desc' },
      take: 3,
      select: { status: true },
    });
    const failing =
      recentTerminal.length >= 3 &&
      recentTerminal.every((w) => w.status === 'FAILED');
    // MODEL-SERVE-001-T26. `hasFailedWindows` was REMOVED here, not merely
    // left unread. It existed only to separate "warming up" from "already
    // broken" for a never-succeeded schedule — an inference from window
    // history that T25's recorded preflight evidence now answers directly.
    // Keeping it computed but unused would leave a reader guessing which
    // axis it still belonged to.

    // MODEL-SERVE-001-T09. TWO separate fields, not "latest window with a
    // non-null reason" — `failureReason` is set on FAILED *and* SKIPPED,
    // and a SKIPPED reason (the INFERENCE_MIN_ROWS threshold message) is
    // NOT an error. Collapsing them would print a threshold message on a
    // `running` card as though it were a fault — the very "two sources of
    // truth for one fact" this feature exists to close, recreated here.
    // `redactUrls` because completeService (this file) stores the infer
    // container's `str(err)` VERBATIM — the one failureReason writer that
    // is never sanitized on the way in (see redact-urls.ts's own doc).
    const [lastFailedWindow, lastSkippedWindow, health] = await Promise.all([
      this.prisma.inferenceWindow.findFirst({
        where: { modelId, status: 'FAILED' },
        orderBy: { windowStart: 'desc' },
        select: { windowStart: true, failureReason: true },
      }),
      this.prisma.inferenceWindow.findFirst({
        where: { modelId, status: 'SKIPPED' },
        orderBy: { windowStart: 'desc' },
        select: { windowStart: true, failureReason: true },
      }),
      // MODEL-SERVE-001-T21. A SEPARATE axis from deployStatus below, never
      // collapsed into it — see lib/model-health.ts's own doc comment.
      this.monitoring.getHealthStatus(modelId),
    ]);

    return {
      statusCode: 200,
      message: 'Inference status',
      type: 'SUCCESS' as const,
      data: {
        enabled: schedule.enabled,
        cadenceMinutes: schedule.cadenceMinutes,
        lastSucceededAt: lastSucceeded?.windowStart ?? null,
        lastTerminalAt: lastTerminal?.windowStart ?? null,
        gapCount,
        staleness,
        failing,
        lastFailure: lastFailedWindow
          ? {
              windowStart: lastFailedWindow.windowStart,
              reason: lastFailedWindow.failureReason
                ? redactUrls(lastFailedWindow.failureReason)
                : null,
            }
          : null,
        lastSkipped: lastSkippedWindow
          ? {
              windowStart: lastSkippedWindow.windowStart,
              reason: lastSkippedWindow.failureReason
                ? redactUrls(lastSkippedWindow.failureReason)
                : null,
            }
          : null,
        // MODEL-SERVE-006-T12. Same classifyDeployStatus every model list/
        // get response now uses (lib/deploy-status.ts) — one state machine,
        // not a second one that could disagree with what the models list
        // shows for this same model.
        // MODEL-SERVE-001-T26. `staleness` and `failing` are still REPORTED
        // above — existing readers use them, and they are true facts about
        // the windows — but they no longer decide this value. They are the
        // monitoring axis's inputs now, and `health` below carries their
        // verdict with a reason code attached.
        deployStatus: classifyDeployStatus({
          enabled: schedule.enabled,
          hasEverSucceeded: lastSucceeded !== null,
          preflightOk: schedule.preflightOk,
        }),
        health,
      },
    };
  }

  /**
   * T11. A range request inserts PENDING rows for windows that have none —
   * the SAME `createMany({ skipDuplicates: true })` the tick itself uses,
   * through the SAME `windowStartsBetween` helper, so the worker cannot
   * distinguish backfill from live. Over-requesting a range is harmless.
   */
  async backfillService(
    modelId: string,
    dto: BackfillInferenceWindowsDto,
    user: Auth.UserPayload,
  ) {
    const model = await this.assertModelAccess(modelId, user);
    const schedule = await this.prisma.inferenceSchedule.findUnique({
      where: { modelId },
    });
    if (!schedule) {
      throw new AppException({
        statusCode: 404,
        message: `Model ${modelId} has no inference schedule.`,
        type: 'ERROR',
      });
    }
    const version = await this.prisma.modelVersion.findFirst({
      where: { modelId, stage: 'PRODUCTION' },
      select: { id: true },
    });
    if (!version) {
      throw new AppException({
        statusCode: 422,
        message: `Model ${modelId} has no PRODUCTION version.`,
        type: 'ERROR',
      });
    }

    const from = new Date(dto.from);
    const to = new Date(dto.to);
    const starts = windowStartsBetween(from, to, schedule.cadenceMinutes);
    const tokenExpiresAt = new Date(Date.now() + INFERENCE_WINDOW_TOKEN_TTL_MS);

    const [result] = await this.prisma.$transaction([
      this.prisma.inferenceWindow.createMany({
        data: starts.map((windowStart) => ({
          modelId,
          modelVersionId: version.id,
          windowStart,
          windowEnd: windowEndFor(windowStart, schedule.cadenceMinutes),
          status: 'PENDING' as const,
          tokenHash: mintRunToken().tokenHash,
          tokenExpiresAt,
        })),
        skipDuplicates: true,
      }),
      logEntry(this.prisma, {
        workspaceId: model.workspaceId,
        userId: user.id,
        action: 'BACKFILL_RUN',
        details: {
          subject: model.name,
          detail: `(${starts.length} window${starts.length === 1 ? '' : 's'})`,
        },
      }),
    ]);

    return {
      statusCode: 201,
      message: `Requested ${starts.length} window(s); ${result.count} newly inserted.`,
      type: 'SUCCESS' as const,
      data: { requested: starts.length, inserted: result.count },
    };
  }

  /**
   * MODEL-SERVE-011-T02. Run the latest due window NOW, instead of waiting
   * up to one INFERENCE_TICK_INTERVAL_MS for the scheduler to notice it.
   *
   * This is a BYPASS OF THE WAIT, NOT OF THE RULES. Every guard the tick
   * applies still applies here, in the same order and with the same
   * messages: a schedule must exist, it must be ENABLED (a stopped model is
   * refused with a 409 rather than quietly started), and a PRODUCTION
   * ModelVersion must exist to pin the window to.
   *
   * The window boundary is computed by the SAME `windowStartsBetween`
   * helper the tick and the backfill route call, over the same
   * `now - lag - cadence` upper bound `insertDueWindows` uses. Nothing here
   * may invent a boundary: `(modelVersionId, windowStart)` is the unique
   * constraint the whole feature rests on, and a boundary computed any
   * other way would mint a SECOND row for a window that already exists
   * (the defect MODEL-SERVE-006-T11 exists to prevent).
   *
   * IDEMPOTENT BY CONSTRUCTION. `skipDuplicates` plus `dispatchOne`'s own
   * `status !== 'PENDING'` guard mean a double-click cannot produce two
   * rows or two containers; the second call reports what the first one's
   * window is already doing.
   */
  async runNowService(modelId: string, user: Auth.UserPayload) {
    await this.assertModelAccess(modelId, user);

    const schedule = await this.prisma.inferenceSchedule.findUnique({
      where: { modelId },
    });
    if (!schedule) {
      throw new AppException({
        statusCode: 404,
        message: `Model ${modelId} has no inference schedule.`,
        type: 'ERROR',
      });
    }
    // Deliberately a 409, not a silent enable: starting inference changes
    // what the plant is running and is the Start button's decision to make,
    // never a side effect of asking for one prediction.
    if (!schedule.enabled) {
      throw new AppException({
        statusCode: 409,
        message: `Model ${modelId} is stopped. Start it before running a prediction.`,
        type: 'ERROR',
      });
    }
    const version = await this.prisma.modelVersion.findFirst({
      where: { modelId, stage: 'PRODUCTION' },
      select: { id: true, algorithm: true },
    });
    if (!version) {
      throw new AppException({
        statusCode: 422,
        message: `Model ${modelId} has no PRODUCTION version.`,
        type: 'ERROR',
      });
    }
    // Run Predict for lstm/gru. Since MODEL-SERVE-045 apps/serving scores
    // sequence models too, so every algorithm tries Serving first — an
    // instant value from the newest row. If a sequence model's live score
    // comes back empty (an older serving image, too little history, Serving
    // down), the press falls back to the window it dispatched: the client
    // polls `windowPredictionService` (MODEL-SERVE-044) and the same toast
    // and chart point follow. A tabular model has no such fallback.
    const isSequence = SEQUENCE_ALGORITHMS.has(version.algorithm);
    const liveScore = async (): Promise<{
      live: LiveScoreOutcome;
      liveVia: 'serving' | 'window';
    }> => {
      const live = await this.scoreLiveAndRecord(modelId, version.id, user.id);
      return { live, liveVia: isSequence && !live.ok ? 'window' : 'serving' };
    };

    const now = Date.now();
    const to = new Date(
      now - (schedule.lagMinutes + schedule.cadenceMinutes) * 60_000,
    );
    const from = new Date(to.getTime() - schedule.cadenceMinutes * 60_000);
    const windowStart = windowStartsBetween(
      from,
      to,
      schedule.cadenceMinutes,
    ).at(-1);
    // UNREACHABLE BY CONSTRUCTION, kept as a defensive narrow rather than a
    // non-null assertion: `[to - cadence, to)` is exactly one cadence wide,
    // and `windowStartsBetween` aligns on the epoch, so such a range always
    // contains exactly one aligned start. The window it yields is always
    // FULLY ELAPSED — windowEnd = windowStart + cadence < to + cadence =
    // now - lag — which is the property that matters here: a fetch for a
    // window whose end has not happened returns a structurally complete,
    // factually partial frame (measured at 19-30 rows against 60,
    // MODEL-SERVE-006-T11). If the helper's contract ever changes, this
    // refuses instead of minting a boundary the tick would never produce.
    if (!windowStart) {
      throw new AppException({
        statusCode: 422,
        message: 'No fully-elapsed window is available to run yet.',
        type: 'ERROR',
      });
    }

    const windowEnd = windowEndFor(windowStart, schedule.cadenceMinutes);
    await this.prisma.inferenceWindow.createMany({
      data: [
        {
          modelId,
          modelVersionId: version.id,
          windowStart,
          windowEnd,
          status: 'PENDING' as const,
          tokenHash: mintRunToken().tokenHash,
          tokenExpiresAt: new Date(Date.now() + INFERENCE_WINDOW_TOKEN_TTL_MS),
        },
      ],
      skipDuplicates: true,
    });

    const window = await this.prisma.inferenceWindow.findUniqueOrThrow({
      where: {
        modelVersionId_windowStart: {
          modelVersionId: version.id,
          windowStart,
        },
      },
      select: { id: true, status: true, windowStart: true, windowEnd: true },
    });

    // The window already exists in a non-PENDING state: report WHAT IT IS
    // rather than re-running it. FAILED is terminal by design (see
    // `retryService`) -- re-running it here would be a second, undeclared
    // retry path that does not carry `attempts` forward.
    if (window.status !== 'PENDING') {
      const stamp = window.windowStart.toISOString();
      const { live, liveVia } = await liveScore();
      return {
        statusCode: 200,
        message:
          window.status === 'FAILED'
            ? `Latest window (${stamp}) already FAILED — retry it from the Logs tab.`
            : `Latest window (${stamp}) already ${window.status}.`,
        type: 'SUCCESS' as const,
        data: {
          windowId: window.id,
          windowStart: stamp,
          windowEnd: window.windowEnd.toISOString(),
          status: window.status,
          dispatched: false,
          live,
          liveVia,
        },
      };
    }

    // NOT awaited. A dispatch spawns a container and materializes a frame;
    // CLAUDE.md's own rule is that an HTTP request does not block on a
    // long-running operation. The same fire-and-forget shape `dispatchDue`
    // uses, with the same error sink -- a failure here writes the window's
    // own FAILED row via `fail()`, which the status/logs reads already
    // surface.
    void this.scheduler.requestDispatch(window.id).catch((err: unknown) => {
      this.log.error(
        `Manual dispatch failed for inference window ${window.id}`,
        err,
      );
    });

    // AWAITED, unlike the dispatch above — and deliberately so. The window
    // plane spawns a container and answers in minutes; this is the warm
    // /predict, seconds, no container. Firing it and forgetting would let
    // the client's own refetch race the prediction, which is the entire
    // reason an operator pressed the button.
    const { live, liveVia } = await liveScore();

    return {
      statusCode: 202,
      message: 'Prediction run queued.',
      type: 'SUCCESS' as const,
      data: {
        windowId: window.id,
        windowStart: window.windowStart.toISOString(),
        windowEnd: window.windowEnd.toISOString(),
        status: window.status,
        dispatched: true,
        live,
        liveVia,
      },
    };
  }

  /**
   * MODEL-SERVE-011-T08. One live score, and it CANNOT fail this request.
   *
   * By the time this runs the window has already been queued — throwing here
   * would report a failure for work that is genuinely underway, and would
   * leave the caller unable to tell which half went wrong. A serving outage
   * is reported as a live-plane reason beside a queued window, never as the
   * whole call failing.
   *
   * `livePredictEnabled` is deliberately NOT consulted: that flag governs the
   * every-N-minutes background sweep, and this is one explicit, operator-
   * initiated score. Per the 2026-09-17 decision the button does not turn the
   * sweep on either — the only persistent trace is `livePredictLastRunAt`,
   * which the driver stamps on every outcome and which a disabled schedule's
   * sweep never reads.
   */
  private async scoreLive(modelId: string): Promise<LiveScoreOutcome> {
    try {
      return await this.livePredict.scoreOne(modelId);
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      this.log.warn(`Live score failed for model ${modelId}: ${reason}`);
      return { ok: false, reason };
    }
  }

  /**
   * One live score for a Run Predict press, remembered so the Monitoring tab
   * can draw it on Actual vs Predict. Recording CANNOT fail the request, for
   * the same reason `scoreLive` cannot: the window is already queued.
   *
   * `live.at` is the newest SOURCE ROW's timestamp (data time, the chart's
   * x position) and may arrive without a timezone. It is read as UTC, the
   * same way the client's `parseServerTimestamp` reads it, or every marker
   * would shift by the server's UTC offset.
   */
  private async scoreLiveAndRecord(
    modelId: string,
    modelVersionId: string,
    userId: string,
  ): Promise<LiveScoreOutcome> {
    const live = await this.scoreLive(modelId);
    if (!live.ok) return live;
    try {
      // `live.at` is the scored frame row's NAIVE Bangkok wall-clock stamp.
      // Reading it as UTC (`…Z`) stored every press 7h in the future, so the
      // "up to now" chart query never returned it (2026-10-16).
      const predictedAt = wallClockToUtc(live.at);
      if (!predictedAt) {
        throw new Error(`unparseable timestamp "${live.at}"`);
      }
      await this.prisma.manualPrediction.create({
        data: {
          modelId,
          modelVersionId,
          predicted: live.predicted,
          predictedAt,
          requestedById: userId,
        },
      });
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      this.log.warn(
        `Could not record Run Predict score for model ${modelId}: ${reason}`,
      );
    }
    return live;
  }

  /**
   * Run Predict for lstm/gru, second half. The client polls this with the
   * window `runNowService` dispatched; once it SUCCEEDED, its newest
   * prediction is read SERVER-side from its own predictions.parquet (never
   * taken from the client) and recorded as a ManualPrediction — the same
   * row a served model's press writes, so the chart draws the same point.
   * Recording is idempotent per (version, predictedAt): a second poll after
   * success adds nothing.
   */
  async windowPredictionService(
    modelId: string,
    windowId: string,
    user: Auth.UserPayload,
  ) {
    await this.assertModelAccess(modelId, user);
    const window = await this.prisma.inferenceWindow.findFirst({
      where: { id: windowId, modelId },
      select: {
        id: true,
        status: true,
        modelVersionId: true,
        predictionsKey: true,
        failureReason: true,
      },
    });
    if (!window) {
      throw new AppException({
        statusCode: 404,
        message: `Inference window ${windowId} not found for this model.`,
        type: 'ERROR',
      });
    }

    const done = (live: LiveScoreOutcome) => ({
      statusCode: 200,
      message: 'Window prediction',
      type: 'SUCCESS' as const,
      data: { status: window.status, pending: false, live },
    });

    if (window.status === 'PENDING' || window.status === 'RUNNING') {
      return {
        statusCode: 200,
        message: 'Window still running',
        type: 'SUCCESS' as const,
        data: {
          status: window.status,
          pending: true,
          live: {
            ok: false,
            reason: 'The window is still running.',
          } as LiveScoreOutcome,
        },
      };
    }
    if (window.status !== 'SUCCEEDED' || !window.predictionsKey) {
      return done({
        ok: false,
        reason:
          window.failureReason ??
          `The window finished ${window.status} with no prediction.`,
      });
    }

    const last = await readLastInferencePrediction({
      source_key: window.predictionsKey,
    });
    if (last.prediction === null || last.timestamp === null) {
      return done({
        ok: false,
        reason: 'The window wrote no prediction rows.',
      });
    }
    const predictedAt = wallClockToUtc(last.timestamp);
    if (!predictedAt) {
      return done({
        ok: false,
        reason: `Unparseable prediction timestamp "${last.timestamp}".`,
      });
    }
    const existing = await this.prisma.manualPrediction.findFirst({
      where: { modelId, modelVersionId: window.modelVersionId, predictedAt },
      select: { id: true },
    });
    if (!existing) {
      await this.prisma.manualPrediction.create({
        data: {
          modelId,
          modelVersionId: window.modelVersionId,
          predicted: last.prediction,
          predictedAt,
          requestedById: user.id,
        },
      });
    }
    return done({ ok: true, predicted: last.prediction, at: last.timestamp });
  }

  /** D9: FAILED is terminal; a retry is explicit and carries `attempts`
   *  forward — the same carry-forward `LoaderJobService.retry` uses. */
  async retryService(
    modelId: string,
    windowId: string,
    user: Auth.UserPayload,
  ) {
    await this.assertModelAccess(modelId, user);
    const window = await this.prisma.inferenceWindow.findFirst({
      where: { id: windowId, modelId },
    });
    if (!window) {
      throw new AppException({
        statusCode: 404,
        message: 'Inference window not found',
        type: 'ERROR',
      });
    }
    if (window.status !== 'FAILED') {
      throw new AppException({
        statusCode: 409,
        message: 'Only a FAILED window can be retried.',
        type: 'ERROR',
      });
    }

    const { tokenHash } = mintRunToken();
    await this.prisma.inferenceWindow.update({
      where: { id: windowId },
      data: {
        status: 'PENDING',
        failureReason: null,
        containerId: null,
        startedAt: null,
        finishedAt: null,
        tokenHash,
        tokenExpiresAt: new Date(Date.now() + INFERENCE_WINDOW_TOKEN_TTL_MS),
      },
    });
    return {
      statusCode: 200,
      message: 'Window queued for retry',
      type: 'SUCCESS' as const,
    };
  }

  /**
   * MODEL-SERVE-001-T10. One window's container stdout, plus the window's
   * own facts. Three things here are deliberate and each has cost something
   * already:
   *
   * REDACTED PER LINE, AT THE READ BOUNDARY. `images/trainer/app/train.py`'s
   * top-level handler passes ONE `str(err)` to two sinks —
   * `_api.log(str(err), 'error')` and `_api.report_failure(str(err))`.
   * MODEL-SERVE-001-T09 found that string leaks a presigned URL's
   * `X-Amz-Signature` (infer.py downloads both the model and the input by
   * presigned URL, and `requests`' HTTPError embeds the full URL) and
   * redacted the `failureReason` sink in `getStatusService`. The log sink
   * was left open, and this endpoint returned `message` raw — against this
   * ledger's own definition of done: "no result bytes and no presigned URLs
   * pass through a log." Read-side only, so the stored row keeps full
   * evidence for server-side logs.
   *
   * NEWEST-FIRST, THEN REVERSED — NOT the training read's `asc` + `take`.
   * `orderBy: 'asc', take: 500` keeps the FIRST 500 lines, which is startup
   * noise, and drops the tail, which is where a FAILED window's failure
   * actually is. It also cannot serve the list's peek ("its last lines") at
   * all. Taking the newest 500 and reversing for display gets both.
   *
   * `latest` RESOLVES SERVER-SIDE. `models/views`' Console holds a Model,
   * not a window id. Resolving it here keeps the peek and the detail tab on
   * one handler and one shape — the divergence T09 had to close for
   * deployStatus one screen over, not repeated here.
   */
  async listLogsService(
    modelId: string,
    windowId: string,
    user: Auth.UserPayload,
  ) {
    await this.assertModelAccess(modelId, user, 'monitoring-read');
    const window = await this.prisma.inferenceWindow.findFirst({
      where:
        windowId === LATEST_WINDOW ? { modelId } : { id: windowId, modelId },
      orderBy: { windowStart: 'desc' },
      select: WINDOW_LOG_CONTEXT_SELECT,
    });
    if (!window) {
      throw new AppException({
        statusCode: 404,
        message:
          windowId === LATEST_WINDOW
            ? 'This model has no inference windows yet'
            : 'Inference window not found',
        type: 'ERROR',
      });
    }

    // One row past the cap is the truncation signal — cheaper than counting
    // on every read, and the count below only runs when it actually bites.
    const newestFirst = await this.prisma.inferenceWindowLog.findMany({
      where: { windowId: window.id },
      orderBy: { createdAt: 'desc' },
      take: WINDOW_LOG_LIMIT + 1,
      select: { id: true, level: true, message: true, createdAt: true },
    });
    const truncated = newestFirst.length > WINDOW_LOG_LIMIT;
    const omittedCount = truncated
      ? (await this.prisma.inferenceWindowLog.count({
          where: { windowId: window.id },
        })) - WINDOW_LOG_LIMIT
      : 0;

    const lines = newestFirst
      .slice(0, WINDOW_LOG_LIMIT)
      .reverse()
      .map((line) => ({ ...line, message: redactUrls(line.message) }));

    return {
      statusCode: 200,
      message: 'Window logs',
      type: 'SUCCESS' as const,
      data: {
        window: {
          ...window,
          failureReason: window.failureReason
            ? redactUrls(window.failureReason)
            : null,
        },
        provenance: await this.windowProvenance(modelId, window.id),
        lines,
        truncated,
        omittedCount,
      },
    };
  }

  /**
   * MODEL-SERVE-001-T10, the other half of the span the user asked for:
   * "from the moment Deploy is pressed through to the console output of the
   * container that scored a window". A container log alone cannot answer
   * that. Two records precede it and neither is interchangeable with the
   * window row:
   *
   *   1. The schedule's own enable transition — Model.data.deployedAt /
   *      deployedBy, stamped by `stampDeployed` on the OFF->ON edge ONLY,
   *      so it is the moment Deploy was pressed and not the last edit.
   *   2. The promote that preceded it — which version this window is
   *      pinned to, who promoted it, and the override reason if the r2
   *      floor was crossed (T06: "an override that left no trace would be
   *      the same as no floor").
   *
   * Read best-effort: a missing schedule stamp or a deleted promoter must
   * never fail the log read, which is the caller's actual question. Same
   * soft-read discipline `getDraftRunService` applies to cvFolds.
   */
  private async windowProvenance(modelId: string, windowId: string) {
    const [model, window] = await Promise.all([
      this.prisma.model.findUnique({
        where: { id: modelId },
        select: { data: true },
      }),
      this.prisma.inferenceWindow.findUnique({
        where: { id: windowId },
        select: {
          modelVersion: {
            select: {
              version: true,
              stage: true,
              promotedAt: true,
              promotionOverride: true,
              promotedBy: { select: { firstName: true, lastName: true } },
            },
          },
        },
      }),
    ]);

    const data = (model?.data ?? {}) as {
      deployedAt?: unknown;
      deployedBy?: unknown;
    };
    const promoter = window?.modelVersion?.promotedBy;

    return {
      deployedAt: typeof data.deployedAt === 'string' ? data.deployedAt : null,
      deployedBy: typeof data.deployedBy === 'string' ? data.deployedBy : null,
      version: window?.modelVersion?.version ?? null,
      stage: window?.modelVersion?.stage ?? null,
      promotedAt: window?.modelVersion?.promotedAt ?? null,
      promotedBy: promoter
        ? `${promoter.firstName} ${promoter.lastName}`.trim()
        : null,
      // Present only when the promote crossed the r2 floor. Redacted for the
      // same reason every other free-text field on this response is: the
      // reason is operator-authored and this is a read boundary.
      promotionOverrideReason: overrideReasonOf(
        window?.modelVersion?.promotionOverride,
      ),
    };
  }

  // ── ground truth (MODEL-SERVE-005-T03) ───────────────────────────────────

  /**
   * Live error for a range, from the joined pairs — plus the coverage that
   * makes the number readable.
   *
   * GROUPED BY VERSION, NEVER POOLED BLIND ACROSS THEM. MODEL-SERVE-006-T07
   * deliberately allows two windows at one windowStart under two versions
   * (shadow evaluation), and each version's target comes from its OWN
   * source run — so two versions in one range can predict DIFFERENT things.
   * One RMSE over that mixture is a number about nothing. Each group states
   * its own `targetColumn`, and the top-level `metrics` is filled only when
   * every joined window in range agrees on one version.
   *
   * `metrics` is `null`, never zeros, when nothing has joined — the whole
   * point of this feature is that "no ground truth yet" and "an error of
   * zero" must never render the same way.
   */
  /**
   * MODEL-SERVE-011-T12. The SCHEDULED plane's own series — one point per
   * window, `predictionMean` with the window's `predictionMin/Max` beside
   * it, read from each window's metrics.json.
   *
   * WHY THIS IS NOT PART OF `getTruthService`. That endpoint answers "what
   * did the model predict AND what was actually measured", and it can only
   * answer for windows whose lab target reported: no truth rows means no
   * pairs object, so the window contributes nothing. Correct for a PAIR,
   * and it made the entire scheduled plane invisible on the Monitoring
   * chart for any model whose target reports daily — 60 predictions per
   * hour, correctly computed, stored, and unreadable. This endpoint answers
   * the narrower question "what did the model predict", which needs no
   * actual at all.
   *
   * SUCCEEDED ONLY, and `metricsKey` NOT NULL. A FAILED or SKIPPED window
   * has no metrics object, and a CANCELED one never ran — including them
   * would put a gap in the series that looks like a quiet plant rather than
   * a window that never produced a number.
   */
  async getScheduledSeriesService(
    modelId: string,
    query: InferenceTruthRangeQueryDto,
    user: Auth.UserPayload,
  ) {
    await this.assertModelAccess(modelId, user, 'monitoring-read');

    const from = new Date(query.from);
    const to = new Date(query.to);

    const windows = await this.prisma.inferenceWindow.findMany({
      where: {
        modelId,
        status: 'SUCCEEDED',
        metricsKey: { not: null },
        windowStart: { gte: from, lte: to },
      },
      orderBy: { windowStart: 'asc' },
      select: { metricsKey: true, modelVersionId: true, windowStart: true },
    });

    if (windows.length === 0) {
      return {
        statusCode: 200,
        message: 'No scheduled windows in range',
        type: 'SUCCESS' as const,
        data: { points: [], windows: 0, missing: 0 },
      };
    }

    const keys = windows.map((w) => w.metricsKey!);
    let series: Awaited<ReturnType<typeof inferenceWindowMetricsSeries>>;
    try {
      series = await inferenceWindowMetricsSeries({ keys });
    } catch (err) {
      // Fail SOFT and say so, the same judgement `getTruthService`'s own
      // object-store read makes: one unreachable object store must not take
      // down a Monitoring tab whose other panels read Postgres.
      const reason = err instanceof Error ? err.message : String(err);
      this.log.warn(
        `Scheduled series read failed for model ${modelId}: ${reason}`,
      );
      return {
        statusCode: 200,
        message: `Scheduled series unavailable: ${reason}`,
        type: 'SUCCESS' as const,
        data: { points: [], windows: windows.length, missing: windows.length },
      };
    }

    // The pinned version travels with the point. A promote mid-range means
    // two adjacent points came from different models, and MODEL-SERVE-006-
    // T07 pinned `modelVersionId` per window precisely so a reader can tell.
    const versionByKey = new Map(
      windows.map((w) => [w.metricsKey!, w.modelVersionId]),
    );

    return {
      statusCode: 200,
      message: 'Scheduled prediction series',
      type: 'SUCCESS' as const,
      data: {
        points: series.points.map((p) => ({
          windowStart: p.window_start,
          windowEnd: p.window_end,
          rowCount: p.row_count,
          mean: p.prediction_mean,
          min: p.prediction_min,
          max: p.prediction_max,
          std: p.prediction_std,
          modelVersionId: versionByKey.get(p.key) ?? null,
        })),
        windows: windows.length,
        missing: series.missing,
      },
    };
  }

  /**
   * The operator's own Run Predict scores in a range, for the Actual vs
   * Predict chart. A read route, so the same `monitoring-read` grant as the
   * scheduled series — never reachable by a write-only permission.
   */
  async getManualPredictionsService(
    modelId: string,
    query: InferenceTruthRangeQueryDto,
    user: Auth.UserPayload,
  ) {
    await this.assertModelAccess(modelId, user, 'monitoring-read');

    const rows = await this.prisma.manualPrediction.findMany({
      where: {
        modelId,
        predictedAt: { gte: new Date(query.from), lte: new Date(query.to) },
      },
      orderBy: { predictedAt: 'asc' },
      select: { predictedAt: true, predicted: true, modelVersionId: true },
    });

    return {
      statusCode: 200,
      message: 'Run Predict scores',
      type: 'SUCCESS' as const,
      data: {
        points: rows.map((r) => ({
          at: r.predictedAt.toISOString(),
          predicted: r.predicted,
          modelVersionId: r.modelVersionId,
        })),
      },
    };
  }

  async getTruthService(
    modelId: string,
    query: InferenceTruthRangeQueryDto,
    user: Auth.UserPayload,
  ) {
    await this.assertModelAccess(modelId, user, 'monitoring-read');

    const from = new Date(query.from);
    const to = new Date(query.to);

    const rows = await this.prisma.inferenceWindowTruth.findMany({
      where: { modelId, windowStart: { gte: from, lte: to } },
      orderBy: { windowStart: 'asc' },
      select: {
        windowStart: true,
        modelVersionId: true,
        targetColumn: true,
        pairsKey: true,
        truthRows: true,
        pairedRows: true,
        // MODEL-SERVE-008-T04. How many predictions the window actually
        // produced, as distinct from how many of them found a partner.
        // Without it the strip can only report the paired count, and a
        // reader counting sparse actual points concludes the model ran
        // that few times — which at a 24h lab cadence understates the
        // scoring rate by a factor of about 24.
        predictionRows: true,
        joinedThrough: true,
        failureReason: true,
        n: true,
        sumSe: true,
        sumAe: true,
        sumSigned: true,
        sumActual: true,
        sumActualSq: true,
        window: { select: { missingPct: true } },
      },
    });

    // Every SUCCEEDED window in range, joined or not — the denominator that
    // turns "3 joined windows" into a statement about coverage rather than
    // an unanchored count.
    const windowsInRange = await this.prisma.inferenceWindow.count({
      where: {
        modelId,
        status: 'SUCCEEDED',
        windowStart: { gte: from, lte: to },
      },
    });
    // T11: a FOURTH empty cause `EmptyTruth` could not previously name.
    // `windowsInRange` counts only SUCCEEDED, so a range where every window
    // was SKIPPED (too few usable rows — T01's real terminal status, not a
    // failure) reads identically to "the scheduler never ran here" even
    // though it ran, fetched, and deliberately declined to score. A SKIPPED
    // window also writes no predictions.parquet, so there is nothing else
    // in range to distinguish the two.
    const windowsSkipped = await this.prisma.inferenceWindow.count({
      where: {
        modelId,
        status: 'SKIPPED',
        windowStart: { gte: from, lte: to },
      },
    });

    // MODEL-SERVE-001-T18. A correctly-empty coverage reads identically at
    // minute 1 and hour 23 of the wait unless the reader can see WHEN the
    // next check happens. `earliestEligibleAt` names it: the earliest
    // SUCCEEDED window in range that has not yet joined — no truth row at
    // all, or one with n = 0 and no failureReason (a real attempt that
    // found nothing YET, still eligible for a retry) — plus this
    // schedule's own truthLagMinutes. A SEPARATE, small query rather than
    // folding into `windowsInRange` above: that count is proven and
    // untouched; this one exists purely to read the `truth` relation the
    // count never needed.
    const schedule = await this.prisma.inferenceSchedule.findUnique({
      where: { modelId },
      // MODEL-SERVE-008-T04. `cadenceMinutes` rides along on the query the
      // lag already needed: the strip must state the two RATES, not only
      // the two counts, and how often this model scores is the half a
      // reader cannot infer from the points in front of them.
      select: { truthLagMinutes: true, cadenceMinutes: true },
    });
    const awaitingWindows = schedule
      ? await this.prisma.inferenceWindow.findMany({
          where: {
            modelId,
            status: 'SUCCEEDED',
            windowStart: { gte: from, lte: to },
          },
          select: {
            windowEnd: true,
            truth: { select: { n: true, failureReason: true } },
          },
        })
      : [];
    const stillAwaiting = awaitingWindows.filter(
      (w) => !w.truth || (w.truth.n === 0 && w.truth.failureReason === null),
    );
    // MODEL-SERVE-008-T01. A window whose lag has ALREADY EXPIRED is not
    // waiting on anything — the lab had its full window and reported
    // nothing. Before this split, `stillAwaiting` kept such a window
    // forever (it joins honestly with n = 0 and no failureReason, which is
    // the same shape as a window that has not been asked yet), so
    // `earliestEligibleAt` named a deadline in the PAST and the panel told
    // a reader to keep waiting for a check that had already happened.
    // Measured live on 2026-09-17: three windows sat 42h past a 24h lag,
    // joined, empty, still rendering "becomes eligible at Sep 15, 08:00".
    // The two states are counted separately and only the genuinely-pending
    // one may produce a time.
    const lagMs = (schedule?.truthLagMinutes ?? 0) * 60_000;
    const nowMs = Date.now();
    const pendingLag = stillAwaiting.filter(
      (w) => w.windowEnd.getTime() + lagMs > nowMs,
    );
    // Lag expired, join attempted or due, no measurement. Disjoint from
    // `windowsFailed`: the sweeper DID reach the source here — the lab
    // simply never reported in this window. At a 24h lab cadence against an
    // hourly schedule this is the common case, not an error.
    const windowsLapsedTruth = stillAwaiting.length - pendingLag.length;
    // Null when nothing in range is still inside its lag — never a guess at
    // a wait that does not exist (no schedule row, every SUCCEEDED window
    // already joined or failed) and never a time that has already passed.
    const earliestEligibleAt =
      schedule && pendingLag.length > 0
        ? new Date(
            Math.min(...pendingLag.map((w) => w.windowEnd.getTime())) + lagMs,
          ).toISOString()
        : null;

    // MODEL-SERVE-009-T05. The target's own per-tag row, written by the same
    // scheduled fetch that writes the features' (T02). Read by TAG rather
    // than by a flag, because `targetColumn` is already what every row in
    // this range agrees the target is.
    // FALLING BACK TO THE VERSION'S OWN TARGET IS THE LOAD-BEARING HALF.
    // `rows` is empty exactly when nothing has joined — which is the state
    // this whole surface exists for, and the state in which a reader most
    // wants to see what the lab last said. Resolving the tag only from a
    // joined row would publish the held value only once a pair already
    // existed, i.e. only when it was least needed.
    const targetTag =
      rows.find((r) => r.targetColumn)?.targetColumn ??
      (
        await this.prisma.modelVersion.findFirst({
          where: { modelId, stage: 'PRODUCTION' },
          select: { sourceRun: { select: { targetY: true } } },
        })
      )?.sourceRun?.targetY ??
      null;
    const targetObservation = targetTag
      ? await this.prisma.tagObservation.findUnique({
          where: { modelId_tag: { modelId, tag: targetTag } },
        })
      : null;

    const joined = rows.filter((r) => r.n > 0);
    // A row the sweeper wrote because the join FAILED, never because the lab
    // was quiet. `poolTruthStats` skips these anyway (n = 0); the count
    // exists so the panel can say which of the two zero states it is in.
    const failedWindows = rows.filter((r) => r.failureReason !== null).length;
    const byVersion = new Map<string, typeof rows>();
    for (const row of joined) {
      const bucket = byVersion.get(row.modelVersionId) ?? [];
      bucket.push(row);
      byVersion.set(row.modelVersionId, bucket);
    }

    const versions = [...byVersion.entries()].map(
      ([modelVersionId, group]) => ({
        modelVersionId,
        // Non-empty by construction: a bucket is only stored after a push.
        targetColumn: group[0].targetColumn,
        metrics: computeLiveError(poolTruthStats(group)),
        pairedRows: group.reduce((sum, r) => sum + r.pairedRows, 0),
        windows: group.length,
      }),
    );

    // Per-window, NOT a mean. MODEL-SERVE-006-T05's stated reason for
    // missingPct is telling real drift apart from a sensor that stopped
    // reporting, and a single averaged number hides the one catastrophic
    // window that is exactly that signal.
    const windows = rows.map((row) => ({
      windowStart: row.windowStart,
      modelVersionId: row.modelVersionId,
      targetColumn: row.targetColumn,
      truthRows: row.truthRows,
      pairedRows: row.pairedRows,
      n: row.n,
      missingPct: row.window?.missingPct ?? null,
      joinedThrough: row.joinedThrough,
      // Set only on a row the sweeper wrote because the join FAILED. This is
      // what separates "the lab has reported nothing yet" (n = 0, no reason)
      // from "we could not ask" (n = 0, reason) — two states a single zero
      // would otherwise flatten into one.
      failureReason: row.failureReason,
    }));
    const missingPcts = windows
      .map((w) => w.missingPct)
      .filter((v): v is number => typeof v === 'number');

    const keys = joined
      .map((r) => r.pairsKey)
      .filter((k): k is string => typeof k === 'string' && k.length > 0);

    let points: Array<{
      timestamp: string;
      predicted: number;
      actual: number;
      residual: number;
    }> = [];
    let truncated = false;
    if (keys.length > 0) {
      // A failed object read must not take down the whole panel: the
      // metrics and coverage above come from Postgres and are still true
      // and still worth showing without the chart's own points.
      try {
        const series = await inferenceWindowTruthSeries({ keys });
        points = series.points;
        truncated = series.truncated;
      } catch (err) {
        this.log.warn(
          `Truth series read failed for model ${modelId}: ${
            err instanceof Error ? err.message : String(err)
          }`,
        );
      }
    }

    return {
      statusCode: 200,
      message: 'Live error',
      type: 'SUCCESS' as const,
      data: {
        points,
        truncated,
        // Filled only when the range speaks with ONE voice; otherwise the
        // caller must read `versions` and say which is which.
        metrics: versions.length === 1 ? versions[0].metrics : null,
        mixedVersions: versions.length > 1,
        versions,
        // The target any row in range knows about, including rows that
        // joined NOTHING. `versions` only holds groups with pairs, so a
        // model still awaiting its first lab sample would otherwise lose the
        // target label entirely — a fact that is knowable and worth showing
        // before any truth arrives.
        targetColumn: rows.find((r) => r.targetColumn)?.targetColumn ?? null,
        // MODEL-SERVE-009-T05. THE TARGET'S OWN LAST REPORTED VALUE, and
        // when it was actually measured — not a pair, and never fed into a
        // residual, an SD band or an R2.
        //
        // The target IS fetched on every window: it sits in the schedule's
        // baseTags beside the features, so a value comes back every
        // interval. What the Count probe establishes (and measured here:
        // truthRows 0 across every joined window) is that almost none of
        // those intervals contained an actual lab EVENT — PI holds a sparse
        // .lab tag's last value between samples, so the hourly series is
        // the same measurement repeated. decisions.held_is_recorded_not_
        // paired: record the verdict, do not pair on it. Publishing this as
        // a measured actual would put a confident error metric against a
        // number nobody measured, which is the defect the probe exists to
        // prevent — so it travels under its own name, with `lastMeasuredAt`
        // beside it, and the caller must say which it is showing.
        targetHeld: targetObservation
          ? {
              tag: targetObservation.tag,
              value: targetObservation.lastValue,
              /** When the lab actually last reported a DIFFERENT number. */
              lastMeasuredAt:
                targetObservation.lastChangedAt?.toISOString() ?? null,
              /** When the fetch last returned it at all — held or not. */
              lastSeenAt: targetObservation.lastSeenAt?.toISOString() ?? null,
              /** How long it has read the same number. */
              heldForMinutes: flatMinutes(targetObservation),
            }
          : null,
        coverage: {
          windowsInRange,
          windowsSkipped,
          windowsJoined: joined.length,
          // DISJOINT from windowsFailed, deliberately: a window whose join
          // failed is not a window waiting on the lab, and counting it in
          // both would make the two chips contradict each other. Floored at
          // zero because a failure row can outlive the SUCCEEDED window
          // count it is subtracted from.
          windowsAwaitingTruth: Math.max(
            0,
            windowsInRange - joined.length - failedWindows,
          ),
          // Windows the sweeper could not ask about at all, as distinct from
          // windows the lab simply has not reported on yet.
          windowsFailed: failedWindows,
          truthRows: rows.reduce((sum, r) => sum + r.truthRows, 0),
          pairedRows: rows.reduce((sum, r) => sum + r.pairedRows, 0),
          // MODEL-SERVE-008-T04. The scored side's own count. Summed over
          // the SAME rows as truthRows and pairedRows so all three describe
          // one range and cannot disagree about which windows they cover.
          predictionRows: rows.reduce((sum, r) => sum + r.predictionRows, 0),
          // Max, not mean — see the per-window comment above.
          maxMissingPct:
            missingPcts.length > 0 ? Math.max(...missingPcts) : null,
          // MODEL-SERVE-001-T18. Null when the model has no InferenceSchedule
          // row — the wait has no meaning without one.
          truthLagMinutes: schedule?.truthLagMinutes ?? null,
          // MODEL-SERVE-008-T04. How often this model scores — null with no
          // schedule, where the question has no answer rather than a
          // default one.
          cadenceMinutes: schedule?.cadenceMinutes ?? null,
          earliestEligibleAt,
          // MODEL-SERVE-008-T01. Windows past their lag that the lab never
          // reported on. A subset of `windowsAwaitingTruth`, not a second
          // count of the same thing: awaiting = still inside the lag PLUS
          // lapsed, and only the lapsed half is a fact rather than a wait.
          windowsLapsedTruth,
        },
        windows,
      },
    };
  }

  /**
   * Force a re-join over a range, through the SAME sweeper path a scheduled
   * join uses — no second implementation, the rule MODEL-SERVE-006-T11
   * applies to backfill.
   *
   * Bounded by the same batch size the sweep uses, so a wide range cannot
   * turn one request into hundreds of historian fetches.
   */
  /**
   * MODEL-SERVE-009-T04. The per-tag CURRENT state, straight from the rows
   * the scheduled fetch writes.
   *
   * WHY THIS EXISTS RATHER THAN THE TAB DERIVING IT AGAIN. The Input Data
   * tab computes last value and last seen IN THE BROWSER by scanning
   * `points[].features` — sampled synchronous-/predict rows. That is a
   * sample of a sample: it is bounded by SERVING_LOG_SAMPLE_RATE, it is
   * empty for any model whose live driver is off, and it says nothing about
   * a tag that arrived Bad, because a logged /predict request only carries
   * what was scored. These rows are the authoritative fetch's own record:
   * written on EVERY scheduled window, before the Bad-row drop, and they
   * never go blank.
   *
   * A SEPARATE ROUTE FROM `/input-status`, DELIBERATELY. That endpoint is a
   * live PI snapshot (MODEL-SERVE-001-T15) answering "is this tag healthy
   * RIGHT NOW", and it degrades to an empty list with an
   * `unavailableReason` whenever PI is unreachable — by design. This one
   * answers "what did the last fetch see", and must keep answering during
   * exactly the outage that blanks the other. Folding them into one
   * response would give a field whose meaning depends on which path last
   * succeeded, which is what decisions.arrival_health_and_pi_quality_are_
   * two_fields exists to prevent.
   */
  async getTagObservationsService(modelId: string, user: Auth.UserPayload) {
    await this.assertModelAccess(modelId, user, 'monitoring-read');

    const rows = await this.prisma.tagObservation.findMany({
      where: { modelId },
      orderBy: { tag: 'asc' },
    });

    return {
      statusCode: 200,
      message: 'Tag observations fetched',
      type: 'SUCCESS' as const,
      data: {
        tags: rows.map((row) => ({
          tag: row.tag,
          lastValue: row.lastValue,
          // The FETCH PATH's arrival health (0 Good / 1 Bad / 2
          // Questionable) — NOT PI's own quality flag, which reaches this
          // system only through /input-status' snapshot.
          lastStatus: row.lastStatus,
          lastSeenAt: row.lastSeenAt?.toISOString() ?? null,
          lastChangedAt: row.lastChangedAt?.toISOString() ?? null,
          lastFetchOutcome: row.lastFetchOutcome,
          // Null when either timestamp is missing — "we do not know how
          // long", which is a different answer from "it changed just now".
          flatMinutes: flatMinutes(row),
        })),
      },
    };
  }

  async rejoinTruthService(
    modelId: string,
    dto: RejoinInferenceTruthDto,
    user: Auth.UserPayload,
  ) {
    await this.assertModelAccess(modelId, user);

    const windows = await this.prisma.inferenceWindow.findMany({
      where: {
        modelId,
        status: 'SUCCEEDED',
        predictionsKey: { not: null },
        windowStart: { gte: new Date(dto.from), lte: new Date(dto.to) },
      },
      select: { id: true },
      orderBy: { windowStart: 'asc' },
      take: env.INFERENCE_TRUTH_BATCH_SIZE,
    });

    let rejoined = 0;
    const failures: string[] = [];
    for (const window of windows) {
      try {
        await this.truthSweeper.joinWindow(window.id);
        rejoined += 1;
      } catch (err) {
        // Reported, not thrown: a caller asking for a range wants to know
        // what DID join as well as what did not.
        failures.push(
          `${window.id}: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }

    return {
      statusCode: 200,
      message: 'Ground-truth re-join complete',
      type: 'SUCCESS' as const,
      data: {
        requested: windows.length,
        rejoined,
        failed: failures.length,
        failures,
      },
    };
  }

  // ── container-facing (InferenceWindowTokenGuard) ────────────────────────

  /** Mirrors `claimJobService`'s shape one entity over: everything the
   *  infer-mode container needs to load its PINNED model version and score
   *  its already-materialized input, in one round trip. */
  async claimService(windowId: string) {
    const window = await this.prisma.inferenceWindow.findUniqueOrThrow({
      where: { id: windowId },
    });
    if (!window.inputKey || !window.inputChecksum) {
      throw new AppException({
        statusCode: 409,
        message: 'Window has no materialized input yet.',
        type: 'ERROR',
      });
    }

    const descriptorResult =
      await this.descriptor.getDescriptorByVersionIdService(
        window.modelVersionId,
      );
    const d = descriptorResult.data;

    const inputPresigned = await presignInferenceWindowObject({
      source_key: window.inputKey,
    });

    // MODEL-SERVE-043. A sequence model scores from `sequenceLength` rows of
    // history: the lead-in (context.parquet) plus this window's own rows,
    // checked for gaps at the schedule's sampling step. Absent / null for
    // every other algorithm, whose container never reads them.
    const contextPresigned =
      window.contextKey && window.contextChecksum
        ? await presignInferenceWindowObject({ source_key: window.contextKey })
        : null;
    const schedule = d.sequenceLength
      ? await this.prisma.inferenceSchedule.findUnique({
          where: { modelId: window.modelId },
          select: { fetchConfig: true },
        })
      : null;
    const intervalTime = schedule
      ? this.asRecord(schedule.fetchConfig).intervalTime
      : undefined;

    return {
      modelId: d.modelId,
      modelVersionId: d.versionId,
      modelUrl: d.modelUrl,
      modelChecksum: d.modelChecksum,
      inputUrl: inputPresigned.data_url,
      inputChecksum: window.inputChecksum,
      featureColumns: d.featureColumns,
      scalers: d.scalers,
      scalingParams: d.scalingParams,
      windowStart: window.windowStart.toISOString(),
      windowEnd: window.windowEnd.toISOString(),
      algorithm: d.algorithm,
      sequenceLength: d.sequenceLength,
      intervalTime: typeof intervalTime === 'string' ? intervalTime : null,
      contextUrl: contextPresigned?.data_url ?? null,
      contextChecksum: contextPresigned ? window.contextChecksum : null,
    };
  }

  /**
   * Persisted, unlike PredictionJob's console-only echo — this feature's
   * own acceptance criteria require per-window logs readable AFTER the
   * container exits, matching ModelTrainingRunLog's role for training.
   */
  async logService(
    windowId: string,
    dto: InferenceWindowLogDto,
  ): Promise<void> {
    await this.prisma.inferenceWindowLog.create({
      data: {
        windowId,
        level: dto.level,
        message: dto.message.slice(0, 4000),
      },
    });
  }

  async uploadUrlsService(windowId: string, dto: InferenceWindowUploadUrlsDto) {
    const window = await this.prisma.inferenceWindow.findUniqueOrThrow({
      where: { id: windowId },
    });
    const { dt, hour } = formatDtHour(window.windowStart);
    return presignInferenceWindowUpload({
      model_id: window.modelId,
      model_version_id: window.modelVersionId,
      dt,
      hour,
      filenames: dto.filenames,
    });
  }

  /** `predictionsKey` is built HERE, server-side, from the window's own
   *  ids — never trusted from the container's request body, matching
   *  `completeJobService`'s `predictionJobKey(...)` discipline one entity
   *  over. */
  async completeService(windowId: string, dto: InferenceWindowCompleteDto) {
    const window = await this.prisma.inferenceWindow.findUniqueOrThrow({
      where: { id: windowId },
    });

    if (dto.status === 'FAILED') {
      await this.prisma.inferenceWindow.update({
        where: { id: windowId },
        data: {
          status: 'FAILED',
          failureReason: dto.failureReason,
          finishedAt: new Date(),
          tokenExpiresAt: new Date(0),
        },
      });
      return { statusCode: 200, message: 'Recorded', type: 'SUCCESS' as const };
    }

    const { dt, hour } = formatDtHour(window.windowStart);
    const predictionsKey = inferenceWindowKey(
      window.modelId,
      window.modelVersionId,
      dt,
      hour,
      PREDICTIONS_FILENAME,
    );
    const metricsKey = dto.uploaded?.includes(METRICS_FILENAME)
      ? inferenceWindowKey(
          window.modelId,
          window.modelVersionId,
          dt,
          hour,
          METRICS_FILENAME,
        )
      : null;

    await this.prisma.inferenceWindow.update({
      where: { id: windowId },
      data: {
        status: 'SUCCEEDED',
        predictionsKey,
        metricsKey,
        finishedAt: new Date(),
        tokenExpiresAt: new Date(0),
      },
    });
    return { statusCode: 200, message: 'Recorded', type: 'SUCCESS' as const };
  }

  // ── helpers ──────────────────────────────────────────────────────────────

  private asRecord(value: unknown): Record<string, unknown> {
    return value && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  }
}
