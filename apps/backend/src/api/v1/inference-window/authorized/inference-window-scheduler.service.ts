import {
  Injectable,
  Logger,
  OnApplicationShutdown,
  OnModuleInit,
} from '@nestjs/common';
import { PrismaService, PrismaTypes } from '@softsensor/prisma';
import { decryptSecret } from '@/lib/crypto';
import { mintRunToken } from '@/lib/mint-run-token';
import {
  materializeInferenceWindow,
  type InferenceWindowMaterializeResult,
} from '@/lib/python-preprocess-client';
import {
  formatDtHour,
  windowFloor,
  windowStartsBetween,
  isLiveWindow,
} from '@/lib/inference-windows';
import { env } from '@/config/env.config';
import { buildPiCredentials } from '@/lib/source-block';
import { nextTagObservation, type FetchOutcome } from '@/lib/tag-observation';
import { readLiveSourceOverride } from '@/lib/live-source-override';
import { contextRowsFor } from '@/lib/sequence-model';
import { FETCH_FAILURE_REASON_PREFIX } from '@/lib/data-source-health';
import { ContainerDispatchService } from '../../trainning-container/authorized/container-dispatch.service';
import { TrainningContainerAuthorizedService } from '../../trainning-container/authorized/trainning-container.authorized.service';
import { ModelServingAuthorizedService } from '../../model-serving/authorized/model-serving.authorized.service';

/** Bounds one tick's requests. Newest first, so only the oldest backfill waits. */
const DUE_WINDOWS_PER_TICK = 500;

function msg(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/**
 * MODEL-SERVE-006-T02. THE TICK INSERTS WINDOWS AND RECONCILES — IT NEVER
 * SCORES.
 *
 * Same `setInterval(...).unref()` shape ModelDraftCleanupAdminService's own
 * MODEL_DRAFT_SWEEP_INTERVAL_MS sweep uses: `<= 0` disables (and says so),
 * errors are logged and swallowed so a bad tick never crashes the process,
 * and the single-replica assumption is documented rather than guarded —
 * overlap between two replicas is wasteful, not corrupting, because every
 * insert is idempotent under InferenceWindow's own unique constraint.
 *
 * Scoring is a SEPARATE, non-awaited path (`dispatchDue`). This split is
 * load-bearing, not stylistic: a missed tick costs nothing (next tick
 * inserts what was missed, per the unique constraint), but if the tick
 * itself scored, a slow window would delay the NEXT tick's own inserts —
 * the interval would become load-bearing, and a missed insert IS a
 * permanent gap in the monitoring record (T01's own finding). Dispatch goes
 * through ContainerDispatchService, so a first boot with a long backfill
 * horizon queues on host capacity instead of spawning dozens at once.
 */
@Injectable()
export class InferenceWindowSchedulerService
  implements OnModuleInit, OnApplicationShutdown
{
  private readonly logger = new Logger(InferenceWindowSchedulerService.name);
  private timer: ReturnType<typeof setInterval> | null = null;
  private dispatching = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly runner: TrainningContainerAuthorizedService,
    private readonly dispatch: ContainerDispatchService,
    private readonly descriptor: ModelServingAuthorizedService,
  ) {}

  onModuleInit(): void {
    this.dispatch.registerInferencePrep((id) => this.dispatchOne(id));
    const intervalMs = env.INFERENCE_TICK_INTERVAL_MS;
    if (intervalMs <= 0) {
      this.logger.log(
        'Inference scheduler tick disabled (INFERENCE_TICK_INTERVAL_MS <= 0).',
      );
      return;
    }
    this.timer = setInterval(() => {
      void this.tick();
    }, intervalMs);
    this.timer.unref();
    this.logger.log(
      `Inference scheduler tick scheduled every ${intervalMs}ms.`,
    );
  }

  onApplicationShutdown(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  private async tick(): Promise<void> {
    try {
      await this.insertDueWindows();
    } catch (err) {
      this.logger.warn(`Inference window insert sweep failed: ${msg(err)}`);
    }
    try {
      await this.reconcileStuckWindows();
    } catch (err) {
      this.logger.warn(`Inference window reconcile sweep failed: ${msg(err)}`);
    }
    void this.dispatchDue();
  }

  private async insertDueWindows(): Promise<void> {
    const schedules = await this.prisma.inferenceSchedule.findMany({
      where: { enabled: true },
    });
    if (schedules.length === 0) return;

    const now = new Date();
    for (const schedule of schedules) {
      const version = await this.prisma.modelVersion.findFirst({
        where: { modelId: schedule.modelId, stage: 'PRODUCTION' },
        select: { id: true, promotedAt: true },
      });

      if (!version) continue;

      const horizonMs =
        now.getTime() - env.INFERENCE_BACKFILL_HORIZON_HOURS * 3_600_000;
      const anchorsMs = [schedule.enabledAt, version.promotedAt]
        .filter((at): at is Date => at instanceof Date)
        .map((at) => windowFloor(at, schedule.cadenceMinutes).getTime());
      const from = new Date(Math.max(horizonMs, ...anchorsMs));

      const to = new Date(
        now.getTime() -
          (schedule.lagMinutes + schedule.cadenceMinutes) * 60_000,
      );
      const starts = windowStartsBetween(from, to, schedule.cadenceMinutes);
      if (starts.length === 0) continue;

      const tokenExpiresAt = new Date(
        Date.now() + env.INFERENCE_WINDOW_TOKEN_TTL_MS,
      );

      await this.prisma.inferenceWindow.createMany({
        data: starts.map((windowStart) => {
          const { tokenHash } = mintRunToken();
          return {
            modelId: schedule.modelId,
            modelVersionId: version.id,
            windowStart,
            windowEnd: new Date(
              windowStart.getTime() + schedule.cadenceMinutes * 60_000,
            ),
            status: 'PENDING' as const,
            tokenHash,
            tokenExpiresAt,
          };
        }),
        skipDuplicates: true,
      });
    }
  }

  /**
   * T02. The first timeout-based reconcile in this codebase —
   * `TrainningContainerAuthorizedService.reconcileOrphanedRuns` is a pure
   * existence check with no clock, because training/batch's create→spawn
   * gap is sub-second. A PENDING→RUNNING window has a whole tick interval
   * between insert and spawn, so an existence check alone is not enough:
   * a container that legitimately never started (a spawn that silently
   * hung) would stay RUNNING forever with nothing to reconcile it.
   */
  private async reconcileStuckWindows(): Promise<void> {
    const cutoff = new Date(Date.now() - env.INFERENCE_WINDOW_STUCK_MS);
    const stuck = await this.prisma.inferenceWindow.findMany({
      where: { status: 'RUNNING', startedAt: { lt: cutoff } },
      select: { id: true, containerId: true },
    });
    for (const window of stuck) {
      if (window.containerId) {
        // Container-existence check, same discipline reconcileOrphanedRuns
        // already applies — a real report having already landed always
        // wins, so this only fires for a row STILL RUNNING past the
        // timeout, never one a real /infer-complete has already resolved.
        const alive = await this.runner.containerExists(window.containerId);
        if (alive) continue;
      }
      await this.prisma.inferenceWindow.update({
        where: { id: window.id },
        data: {
          status: 'FAILED',
          failureReason: `Window exceeded ${env.INFERENCE_WINDOW_STUCK_MS}ms without completing — reconciled at the next tick.`,
          finishedAt: new Date(),
          tokenExpiresAt: new Date(0),
        },
      });
    }
  }

  /**
   * Requests preparation for every PENDING window of a running schedule.
   * Out of band from the tick's own error handling, and repeatable: the queue
   * dedupes a window already waiting.
   *
   * NEWEST FIRST, AND LIVE AHEAD OF BACKFILL. A freshly enabled schedule has up
   * to INFERENCE_BACKFILL_HORIZON_HOURS of windows to replay. Working oldest
   * first left `deriveDeployStatuses`, which measures staleness from the most
   * recent SUCCEEDED window, reporting a healthy model STALE for the whole
   * drain, and let one model's backfill hold every other model's live window
   * behind it. So the current window of EVERY model outranks all backfill. The
   * trade is that a permanently saturated queue leaves the oldest backfill
   * unclaimed, accepted because a fresh reading is worth more than an old one.
   */
  private async dispatchDue(): Promise<void> {
    if (this.dispatching) return; // one dispatch pass in flight at a time
    this.dispatching = true;
    try {
      // MODEL-SERVE-001-T19. `insertDueWindows` already filters on
      // `enabled: true` — this claim did not, so a Stop stopped FUTURE
      // rows and did nothing to whatever was already PENDING, which kept
      // draining one window per tick as if Stop had no effect. No
      // InferenceWindow → InferenceSchedule relation exists (they join on
      // modelId only, per schema.prisma), so this is the same two-step
      // shape `deriveDeployStatuses` already uses, not a nested `where`.
      //
      // T20: this scope is now belt-and-suspenders, not the only guard —
      // `putScheduleService`'s disable branch resolves every PENDING row to
      // CANCELED in the same transaction that flips `enabled: false`, so
      // there is nothing left here for a stopped schedule to claim. Kept
      // rather than removed: it still protects a schedule disabled between
      // this query and the CANCELED write actually landing.
      //
      // One race this does NOT close, accepted rather than guarded: if a
      // Stop lands after `dispatchOne`'s own `status !== 'PENDING'` check
      // (below) but before its container spawns, that container still
      // runs and `completeService` writes SUCCEEDED over the window —
      // real, self-consistent data, not corruption, under the same
      // single-replica assumption this file's own module doc already
      // documents.
      const enabledSchedules = await this.prisma.inferenceSchedule.findMany({
        where: { enabled: true },
        select: { modelId: true, cadenceMinutes: true, lagMinutes: true },
      });
      if (enabledSchedules.length === 0) return;
      const scheduleByModel = new Map(
        enabledSchedules.map((s) => [s.modelId, s]),
      );

      const due = await this.prisma.inferenceWindow.findMany({
        where: {
          status: 'PENDING',
          modelId: { in: enabledSchedules.map((s) => s.modelId) },
        },
        orderBy: { windowStart: 'desc' },
        take: DUE_WINDOWS_PER_TICK,
        select: { id: true, modelId: true, windowStart: true },
      });
      const now = new Date();
      for (const window of due) {
        const schedule = scheduleByModel.get(window.modelId);
        if (!schedule) continue;
        await this.dispatch.enqueueInferencePrep(
          window.id,
          isLiveWindow(window.windowStart, schedule, now),
        );
      }
    } finally {
      this.dispatching = false;
    }
  }

  /** MODEL-SERVE-011-T01. An operator's run-now: queued at live priority
   *  instead of waiting for the next tick. Resolves once queued. */
  requestDispatch(windowId: string): Promise<void> {
    return this.dispatch.enqueueInferencePrep(windowId, true);
  }

  /**
   * CONTAINER-QUEUE-001. Runs on the inference-prep queue: fetches and
   * materializes one window, then queues it for a container. Kept out of the
   * admission worker because a slow PI fetch there would hold up every job.
   *
   * The `status !== 'PENDING'` guard makes a repeat a no-op. The `enabled`
   * filter lives in `dispatchDue`; `runNowService` refuses a stopped schedule
   * itself, with a 409 that says so.
   */
  async dispatchOne(windowId: string): Promise<void> {
    const window = await this.prisma.inferenceWindow.findUnique({
      where: { id: windowId },
    });
    // Already picked up by a concurrent pass, or reconciled away since the
    // batch was read — nothing to do.
    if (!window || window.status !== 'PENDING') return;

    const schedule = await this.prisma.inferenceSchedule.findUnique({
      where: { modelId: window.modelId },
    });
    if (!schedule) {
      await this.fail(window.id, 'No InferenceSchedule found for this model.');
      return;
    }

    // Two steps, two reasons. Prep (descriptor, feature recipe) failing is
    // the model's problem; only the fetch step below says anything about the
    // data source, and DataSourceHealthService counts only that prefix
    // (FETCH_FAILURE_REASON_PREFIX) toward "Cannot fetch data".
    let prep: {
      d: Awaited<
        ReturnType<
          ModelServingAuthorizedService['getDescriptorByVersionIdService']
        >
      >['data'];
      featureSpecKey: string;
    };
    try {
      const descriptorResult =
        await this.descriptor.getDescriptorByVersionIdService(
          window.modelVersionId,
        );
      const d = descriptorResult.data;
      // The descriptor's own response shape has no featureSpecKey field
      // (apps/serving reads scalers/scalingParams already flattened, not
      // the raw key) — read straight off the pinned ModelVersion row
      // instead of widening a response contract shared with the serving
      // process for one field.
      const version = await this.prisma.modelVersion.findUniqueOrThrow({
        where: { id: window.modelVersionId },
        select: { featureSpecKey: true },
      });
      if (!version.featureSpecKey) {
        throw new Error(
          `ModelVersion ${window.modelVersionId} has no featureSpecKey — cannot resolve its feature recipe.`,
        );
      }
      prep = { d, featureSpecKey: version.featureSpecKey };
    } catch (err) {
      await this.fail(window.id, `Inference prep failed: ${msg(err)}`);
      return;
    }

    let materialized: InferenceWindowMaterializeResult;
    try {
      const { d, featureSpecKey } = prep;
      const { dt, hour } = formatDtHour(window.windowStart);
      const fetchConfig = withTargetTag(
        this.asFetchConfig(schedule.fetchConfig),
        d.targetY,
      );
      const source = await this.resolveSource(schedule.sourceId, fetchConfig);

      materialized = await materializeInferenceWindow({
        feature_spec_key: featureSpecKey,
        feature_columns: d.featureColumns,
        // MODEL-SERVE-009-T05. The descriptor already resolves the target
        // through sourceRun, so no extra read. It is NOT added to
        // feature_columns — the target must never enter the scored frame.
        target_column: d.targetY,
        model_id: window.modelId,
        model_version_id: window.modelVersionId,
        dt,
        hour,
        window_start: window.windowStart.toISOString(),
        window_end: window.windowEnd.toISOString(),
        interval: fetchConfig.intervalTime,
        // MODEL-SERVE-043. A sequence model needs `sequence_length - 1` rows
        // of history before windowStart; 0 for every other algorithm.
        context_rows: contextRowsFor(d.sequenceLength),
        ...source,
      });
    } catch (err) {
      await this.fail(window.id, `${FETCH_FAILURE_REASON_PREFIX} ${msg(err)}`);
      return;
    }

    // MODEL-SERVE-009-T02. Per-tag current state, from the summary python
    // read BEFORE its own Bad-row drop. Deliberately NOT inside the window
    // update's transaction: a TagObservation write failing must not cost
    // the window its input pointer, which is the scored record. Best-effort
    // in the same spirit as MODEL-SERVE-005-T01's prediction-log ingest.
    await this.writeTagObservations(
      window.modelId,
      window.id,
      materialized.tag_observations,
      'SUCCEEDED',
    );

    await this.prisma.inferenceWindow.update({
      where: { id: window.id },
      data: {
        inputKey: materialized.object_key,
        inputChecksum: materialized.checksum,
        // MODEL-SERVE-043. Written every time, null included: a retry that
        // found no Good lead-in must not leave a previous attempt's pointer.
        contextKey: materialized.context_object_key,
        contextChecksum: materialized.context_checksum,
        inputRows: materialized.scored_rows,
        missingPct: materialized.missing_pct,
        // MODEL-SERVE-001-T17. Written in this SAME statement, BEFORE the
        // SKIPPED branch below — a below-floor window still gets a real
        // histogram/stats row, per this task's own no-status-whitelist
        // rule. `PrismaTypes.DbNull`, not a bare JS `null`, for the null
        // case: a plain `null` is type-rejected on a nullable Json column
        // (the same trap `ingestPredictionLogService`'s own
        // featureHistograms write already documents).
        featureHistograms:
          materialized.feature_histograms === null
            ? PrismaTypes.DbNull
            : materialized.feature_histograms,
        featureStats:
          materialized.feature_stats === null
            ? PrismaTypes.DbNull
            : materialized.feature_stats,
        // MODEL-SERVE-018. Own columns, never keys of the feature maps —
        // target drift is display-only (MODEL-SERVE-018-D01/D02).
        targetStats:
          materialized.target_stats === null
            ? PrismaTypes.DbNull
            : materialized.target_stats,
        targetHistogram:
          materialized.target_histogram === null
            ? PrismaTypes.DbNull
            : materialized.target_histogram,
      },
    });

    // T05/T01: too few usable rows is SKIPPED, a real terminal status, not
    // FAILED — a quiet plant is not an incident, and conflating the two
    // would make the staleness alarm cry wolf on it.
    //
    // MODEL-SERVE-001-T14: the floor is THIS schedule's own `minRows`, not
    // the global `env.INFERENCE_MIN_ROWS` — `putScheduleService` already
    // derived it from this schedule's real `cadenceMinutes`/`intervalTime`
    // (falling back to the global default when that is not derivable), so
    // reading it off the row here is what makes that derivation actually
    // take effect. A schedule fetching at a 5-minute interval no longer
    // reads SKIPPED against a floor sized for a 1-minute one.
    if (materialized.scored_rows < schedule.minRows) {
      await this.prisma.inferenceWindow.update({
        where: { id: window.id },
        data: {
          status: 'SKIPPED',
          failureReason: `Only ${materialized.scored_rows} usable row(s), below this schedule's minRows (${schedule.minRows}).`,
          finishedAt: new Date(),
          tokenExpiresAt: new Date(0),
        },
      });
      return;
    }

    await this.dispatch.enqueue('infer', window.id, {
      live: isLiveWindow(window.windowStart, schedule, new Date()),
    });
  }

  /**
   * MODEL-SERVE-009-T02. Fold one fetch's per-tag readings into the stored
   * current state, one row per (model, tag), updated in place.
   *
   * WHY `updatedAt` ALONE IS NOT ENOUGH, and why a FAILED fetch calls this
   * too: if a source outage simply skipped the write, a multi-hour NXDOMAIN
   * would be indistinguishable from a multi-hour freeze — and PI is
   * measurably intermittent from this environment (MODEL-SERVE-001-V12's
   * blocker, and the same host observed succeeding and failing an hour
   * apart). An absent fetch is not a flat tag. On a failure there are no
   * readings at all, so only `lastFetchOutcome` moves and the two timestamps
   * stay exactly where they were: nothing arrived, so nothing arrived.
   *
   * BEST-EFFORT BY DESIGN: a write failure here is logged and dropped. The
   * window's own scored record is the thing that must not be lost, and this
   * is derived state that the next fetch will rewrite anyway.
   */
  private async writeTagObservations(
    modelId: string,
    windowId: string,
    readings: Record<
      string,
      { last_value: number; last_status: number; observed_at: string }
    >,
    outcome: FetchOutcome,
  ): Promise<void> {
    try {
      if (outcome !== 'SUCCEEDED') {
        // No readings to fold — record only that the fetch failed, on the
        // rows this model already has. `updateMany` so a model with no rows
        // yet is a no-op rather than an error.
        await this.prisma.tagObservation.updateMany({
          where: { modelId },
          data: { lastFetchOutcome: outcome, lastWindowId: windowId },
        });
        return;
      }

      // `readings` is guaranteed an object by the zod `.default({})` on the
      // materialize schema, but the guard stays: a caller that bypasses
      // that parse (a test mocking the client directly, a future internal
      // call site) would otherwise throw INSIDE the best-effort catch,
      // which turns a missing feature into a silent warning rather than a
      // visible one.
      const tags = Object.keys(readings ?? {});
      if (tags.length === 0) return;

      const existing = await this.prisma.tagObservation.findMany({
        where: { modelId, tag: { in: tags } },
        select: {
          tag: true,
          lastValue: true,
          lastChangedAt: true,
          lastSeenAt: true,
        },
      });
      const byTag = new Map(existing.map((r) => [r.tag, r]));
      const now = new Date();

      for (const tag of tags) {
        const reading = readings[tag];
        const prior = byTag.get(tag) ?? null;
        const next = nextTagObservation(
          {
            lastValue: reading.last_value,
            lastStatus: reading.last_status,
            observedAt: reading.observed_at,
          },
          prior
            ? {
                lastValue: prior.lastValue,
                lastChangedAt: prior.lastChangedAt,
                lastSeenAt: prior.lastSeenAt,
              }
            : null,
          now,
        );
        // Null means the reading is OLDER than what is stored — a retry or
        // a backfill replaying a past window. Current state must not walk
        // backwards, so this tag is skipped entirely: the window's own
        // record already holds that history.
        if (!next) continue;
        // Upsert on the (modelId, tag) unique key — the constraint is what
        // makes "updated in place" enforceable by the database rather than
        // by every caller remembering to.
        await this.prisma.tagObservation.upsert({
          where: { modelId_tag: { modelId, tag } },
          create: { modelId, tag, lastWindowId: windowId, ...next },
          update: { lastWindowId: windowId, ...next },
        });
      }
    } catch (err) {
      this.logger.warn(
        `TagObservation write failed for model ${modelId}: ${msg(err)}`,
      );
    }
  }

  private async fail(windowId: string, reason: string): Promise<void> {
    const failed = await this.prisma.inferenceWindow.update({
      where: { id: windowId },
      data: {
        status: 'FAILED',
        failureReason: reason.slice(0, 2000),
        finishedAt: new Date(),
        tokenExpiresAt: new Date(0),
      },
    });

    // MODEL-SERVE-009-T02. A failed fetch is its OWN outcome and must not
    // leave the per-tag rows untouched: MODEL-SERVE-009's findings[9] —
    // an absent fetch is not a flat tag, and this host is measurably
    // intermittent. Timestamps stay where they were (nothing arrived), only
    // the outcome moves, so a reader can tell "flat for six hours" from
    // "unreachable for six hours".
    await this.writeTagObservations(failed.modelId, windowId, {}, 'FAILED');
  }

  /** Public since MODEL-SERVE-005-T03: the truth sweeper resolves the same
   *  source from the same stored `fetchConfig`, and must not grow a second
   *  copy of this mapping to disagree with. */
  asFetchConfig(value: unknown): {
    intervalTime: string;
    calcType?: string;
    calcBasis?: string;
    table?: string;
    timeColumn?: string;
    tags?: string[];
    /** MODEL-SERVE-037-T03. Training column -> PI tag, only under a live
     *  source override. `tags` are then the PI names (what is fetched). */
    columnTagMap?: Record<string, string>;
  } {
    const raw = (value ?? {}) as Record<string, unknown>;
    return {
      intervalTime:
        typeof raw.intervalTime === 'string' ? raw.intervalTime : '1m',
      calcType: typeof raw.calcType === 'string' ? raw.calcType : undefined,
      calcBasis: typeof raw.calcBasis === 'string' ? raw.calcBasis : undefined,
      table: typeof raw.table === 'string' ? raw.table : undefined,
      timeColumn:
        typeof raw.timeColumn === 'string' ? raw.timeColumn : undefined,
      tags: Array.isArray(raw.baseTags)
        ? raw.baseTags.filter((t): t is string => typeof t === 'string')
        : undefined,
      columnTagMap: readLiveSourceOverride(value)?.columnTagMap,
    };
  }

  /**
   * Resolves ONE DataSource's decrypted credentials into the `pi`/`sql`
   * shape `materializeInferenceWindow` forwards to python — the same
   * mapping `DataSourceConnectService`'s private `buildPiCredentials`/
   * `buildSqlCredentials` already apply, duplicated here rather than
   * reused because that service's own `resolveById` enforces a per-USER
   * ownership check this background tick has no user session to satisfy.
   * Ownership is verified ONCE, when a human enables the schedule
   * (`putScheduleService`'s own `assertModelAccess` + DataSource read); the
   * tick trusts the stored `sourceId` the same way any other background
   * job trusts a foreign key a request handler already validated.
   */
  async resolveSource(
    sourceId: string,
    fetchConfig: ReturnType<InferenceWindowSchedulerService['asFetchConfig']>,
  ): Promise<{
    pi?: Record<string, unknown>;
    sql?: Record<string, unknown>;
    // MODEL-SERVE-037-T03. Rides along with the credentials so every python
    // call that spreads this result renames the fetched tags back.
    column_tag_map?: Record<string, string>;
  }> {
    const row = await this.prisma.dataSource.findUnique({
      where: { id: sourceId },
    });
    if (!row) {
      throw new Error(`DataSource ${sourceId} not found.`);
    }
    const secret = decryptSecret(row.secretCiphertext);
    const config = (row.config ?? {}) as Record<string, unknown>;
    const mapped = fetchConfig.columnTagMap
      ? { column_tag_map: fetchConfig.columnTagMap }
      : {};

    if (row.type === 'aveva') {
      return {
        ...mapped,
        pi: {
          credentials: buildPiCredentials(row, secret),
          tag_list: fetchConfig.tags ?? [],
          // Placeholders — materialize_window overrides start_time/end_time
          // with its own widened fetch range before calling out to PI.
          start_time: '1970-01-01 00:00:00.000000',
          end_time: '1970-01-01 00:00:00.000000',
          cal_basis: fetchConfig.calcBasis ?? 'TimeWeighted',
          summary_type: [fetchConfig.calcType ?? 'Average'],
          summary_duration: fetchConfig.intervalTime,
        },
      };
    }
    if (row.type === 'sql') {
      return {
        ...mapped,
        sql: {
          query: {
            credentials: {
              driver: (config.driver as string) ?? '',
              host: row.host,
              port: config.port,
              database: row.dbName,
              user: row.username,
              password: secret,
              ...(typeof config.schema === 'string'
                ? { schema: config.schema }
                : {}),
            },
            table: fetchConfig.table ?? '',
            time_column: fetchConfig.timeColumn,
            limit: 50_000,
          },
          timestamp_column: fetchConfig.timeColumn ?? 'timestamp',
          tags: fetchConfig.tags,
        },
      };
    }
    throw new Error(
      `DataSource ${sourceId} has unsupported type '${row.type}' for scheduled inference.`,
    );
  }
}

/**
 * MODEL-IMPORT-021. The lab target is read on every window beside the inputs:
 * its held value is the "Actual" line on Monitoring (MODEL-SERVE-009-T05) and
 * the tag-observation row behind it. A platform dataset has it in
 * `baseTags`; an uploaded model's schedule, enabled before this fix, did not,
 * so its Monitoring showed Predict only. Added here when missing, so those
 * schedules need no re-enable. Not under a live source override, whose tags
 * are mapped PI names the target is not one of. Never a model input: the
 * scored frame is `feature_columns`.
 */
export function withTargetTag<
  T extends { tags?: string[]; columnTagMap?: Record<string, string> },
>(fetchConfig: T, targetY: string | null | undefined): T {
  const tags = fetchConfig.tags;
  if (!targetY || !tags || fetchConfig.columnTagMap || tags.includes(targetY)) {
    return fetchConfig;
  }
  return { ...fetchConfig, tags: [...tags, targetY] };
}
