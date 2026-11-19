import { Injectable, Logger } from '@nestjs/common';
import { PrismaService, PrismaTypes } from '@softsensor/prisma';
import {
  buildDailySummaryMessage,
  buildDataSourceMessage,
  buildDigestMessage,
  buildNotificationMessage,
} from '@/lib/notification-message';
import {
  DATA_SOURCE_DOWN,
  DATA_SOURCE_RECOVERED,
  dataSourceEventKey,
  type DataSourceNotice,
} from '@/lib/data-source-notify';
import type { DigestData } from '@/lib/notification-digest';
import { notificationHeadline } from '@/lib/notification-headline';
import { playbookFor, type HealthEvidence } from '@/lib/notification-playbook';
import { decideDelivery } from '@/lib/notification-suppression';
import { loadHandling } from './notification-handling';
import {
  DAILY_SUMMARY_EVENT,
  type DailySummaryData,
} from '@/lib/notification-daily-summary';

/** Same order every severity comparison in this feature uses — a channel's
 *  `minSeverity` is a FLOOR, so an event ranked below it is silently
 *  dropped for that channel, never queued and never failed. */
const SEVERITY_RANK: Record<string, number> = {
  INFO: 0,
  WARNING: 1,
  CRITICAL: 2,
};

export interface EnqueueParams {
  workspaceId: string;
  modelId: string;
  modelName: string;
  workspaceName: string;
  axis: 'DEPLOY' | 'MONITORING' | null;
  event: string;
  severity: 'INFO' | 'WARNING' | 'CRITICAL';
  title: string;
  detail: string;
  rawDetailSuffix?: string | null;
  frozenColumns?: { column: string; flatMinutes: number | null }[];
  /** MODEL-HEALTH-TIMELINE. The numbers behind this transition, kept on the
   *  `NotificationEvent` row only (never sent) so the model's Health
   *  timeline can show WHY it fired long after `ModelAlertState` moved on. */
  evidence?: HealthEvidence;
  at: Date;
  /**
   * MODEL-SERVE-022-T07/D09. The five-word vocabulary
   * (normal/warning/alert/offline/frozen), computed by the CALLER via
   * `lib/notification-monitoring-status.ts` — stored on `NotificationEvent`
   * for the navbar bell. Undefined/null for a discrete event with no axis
   * reading (VERSION_PROMOTED, RETRAIN_*, MODEL_STARTED/STOPPED).
   */
  fromStatus?: string | null;
  toStatus?: string | null;
  /** The RAW HealthReason code (e.g. SOURCE_UNREACHABLE) — the client labels
   *  it, this table never stores a display string (D02). */
  reason?: string | null;
  /**
   * Whatever makes THIS occurrence of the event unique for this model —
   * mixed with modelId/axis to build `NotificationDelivery.eventKey`
   * (unique per channel) AND `NotificationEvent.dedupeKey` (unique per
   * occurrence). For a sweep-driven transition this is
   * `${status}:${reason}:${at.getTime()}`; for a discrete event tied to a
   * real row (a promote, a retrain job) it should be that row's own id, so
   * a genuinely repeated real-world event never collides with an earlier
   * one under the unique constraint.
   */
  eventKeySeed: string;
  /**
   * MODEL-SERVE-031. False writes the `NotificationEvent` (the navbar bell
   * still reads it) but NO per-model `NotificationDelivery` — the evaluator
   * sends one workspace digest per channel instead (`enqueueDigest`).
   * Defaults to true, so every discrete write site is unchanged.
   */
  deliver?: boolean;
  /** MODEL-HEALTH-V2. The event kind channels are matched on when it differs
   *  from the recorded kind — a "shelve ended, still critical" row is stored
   *  as SHELVE_ENDED but reaches channels that subscribed to the alert. */
  channelEvent?: string;
}

export interface EnqueueDigestParams {
  channelId: string;
  workspaceId: string;
  digest: DigestData;
  severity: 'INFO' | 'WARNING' | 'CRITICAL';
  at: Date;
  /** Unique per channel per sweep — `NotificationDelivery`'s
   *  `(channelId, eventKey)` unique index makes a replay harmless. */
  eventKeySeed: string;
}

export const MONITORING_DIGEST_EVENT = 'MONITORING_DIGEST';

/**
 * MODEL-SERVE-022-D04/D10/T03/T07. THE OUTBOX WRITER — never sends anything
 * itself (`NotificationDeliveryService` does that, on its own sweep).
 *
 * Writes the SINGLE `NotificationEvent` row every surface (Teams, e-mail,
 * the navbar bell) reads from — UNCONDITIONALLY, before any channel is
 * looked up, since the in-app feed exists even in a workspace with zero
 * configured channels (T07 audit_findings). Only then does it filter the
 * workspace's channels against the event/severity/mute rules and write one
 * `NotificationDelivery` row per matching channel, each pointing back at
 * that event via `eventId`.
 *
 * `enqueueInTx` takes the CALLER'S transaction client so the evaluator can
 * write `ModelAlertState` and enqueue the event+deliveries atomically
 * (V04) — this class holds no transaction of its own for that path.
 * `enqueueDiscrete` is the OTHER shape: a write site (promote, retrain,
 * preflight) that already committed its own durable write and now wants to
 * notify BEST-EFFORT, never risking the caller's own success on a
 * notification failure.
 */
@Injectable()
export class NotificationOutboxService {
  private readonly log = new Logger(NotificationOutboxService.name);

  constructor(private readonly prisma: PrismaService) {}

  async enqueueInTx(
    tx: PrismaTypes.TransactionClient,
    params: EnqueueParams,
  ): Promise<void> {
    const msg = buildNotificationMessage({
      modelId: params.modelId,
      modelName: params.modelName,
      workspaceName: params.workspaceName,
      axis: params.axis,
      title: params.title,
      detail: params.detail,
      rawDetailSuffix: params.rawDetailSuffix,
      frozenColumns: params.frozenColumns,
      severity: params.severity,
      at: params.at,
      // Teams emoji + "what to do next" (single-event card only).
      tone:
        params.toStatus === 'normal'
          ? 'good'
          : params.severity === 'CRITICAL'
            ? 'critical'
            : params.severity === 'WARNING'
              ? 'warning'
              : 'info',
      hint:
        playbookFor({
          kind: params.event,
          reason: params.reason,
          toStatus: params.toStatus,
        }).action ??
        notificationHeadline({
          kind: params.event,
          modelName: params.modelName,
          fromStatus: params.fromStatus,
          toStatus: params.toStatus,
        }).hint,
    });
    // V02: payload is built from an ALREADY-REDACTED message (the builder
    // redacts `rawDetailSuffix` before returning) — every row below is a
    // sink for whatever failureReason/preflightReason text it carries, so
    // redaction cannot happen only at send time.
    const message = {
      title: msg.title,
      bodyText: msg.bodyText,
      modelUrl: msg.modelUrl,
      ...(msg.tone ? { tone: msg.tone } : {}),
      ...(msg.hint ? { hint: msg.hint } : {}),
    };
    const payload = message as PrismaTypes.InputJsonValue;

    // dedupeKey/eventKey share one value: it is already unique per REAL
    // occurrence (model + axis + transition/seed), never per channel, so
    // the exact string that guarantees "one NotificationDelivery row per
    // channel per occurrence" also guarantees "one NotificationEvent row
    // per occurrence" — one string, two uniqueness guarantees, not two.
    const dedupeKey = `${params.modelId}:${params.axis ?? 'NONE'}:${params.eventKeySeed}`;

    // MODEL-SERVE-022-D10/T07. `update: {}` on replay: the FIRST write is
    // authoritative — a retried evaluator pass or write-site call must
    // never overwrite an already-recorded event.
    const event = await tx.notificationEvent.upsert({
      where: { dedupeKey },
      create: {
        workspaceId: params.workspaceId,
        modelId: params.modelId,
        axis: params.axis,
        kind: params.event,
        severity: params.severity,
        fromStatus: params.fromStatus ?? null,
        toStatus: params.toStatus ?? null,
        reason: params.reason ?? null,
        // Evidence on the event row only — deliveries keep the sent message.
        payload: params.evidence
          ? {
              ...message,
              evidence: { ...params.evidence },
            }
          : payload,
        dedupeKey,
      },
      update: {},
    });

    const channels = await tx.notificationChannel.findMany({
      where: {
        workspaceId: params.workspaceId,
        enabled: true,
        events: { has: params.channelEvent ?? params.event },
        // Explicit allow-list (MODEL-SERVE-022-D-FOCUS): only channels that
        // selected this model.
        focusModelIds: { has: params.modelId },
      },
    });
    const eligible = channels.filter(
      (c) => SEVERITY_RANK[params.severity] >= SEVERITY_RANK[c.minSeverity],
    );
    if (eligible.length === 0 || params.deliver === false) return;

    // MODEL-HEALTH-V2. Plant maintenance and an active shelve silence the
    // channels; the event row above is still the record. An acknowledgement
    // is about a monitoring episode, so it never silences a discrete event.
    const handling = await loadHandling(tx, params.modelId, params.at);
    const decision = decideDelivery(
      { ...handling, ack: null },
      {
        kind: params.event,
        severity: params.severity,
        reason: params.reason ?? null,
        toStatus: params.toStatus ?? null,
      },
    );
    if (!decision.deliver) return;

    const rows = eligible.map((c) => ({
      channelId: c.id,
      eventId: event.id,
      modelId: params.modelId,
      axis: params.axis,
      event: params.event,
      severity: params.severity,
      eventKey: dedupeKey,
      payload,
    }));

    // `skipDuplicates`: a retried evaluator pass (before its own
    // transaction committed) could reach here again with the SAME
    // eventKey — the unique index is the real backstop, this just avoids
    // a thrown P2002 turning a harmless replay into a sweep-ending error.
    await tx.notificationDelivery.createMany({
      data: rows,
      skipDuplicates: true,
    });
  }

  /** Best-effort: NEVER throws. A write site (promote, retrain, preflight,
   *  start/stop) has already committed its own durable write before
   *  calling this — a notification failure must never surface there. */
  async enqueueDiscrete(params: EnqueueParams): Promise<void> {
    try {
      await this.prisma.$transaction((tx) => this.enqueueInTx(tx, params));
    } catch (err) {
      this.log.warn(
        `notification enqueue failed for model ${params.modelId} event ${params.event}: ${(err as Error).message}`,
      );
    }
  }

  /** One daily-summary delivery for ONE channel. `eventKey` carries the
   *  plant-local date, so the `(channelId, eventKey)` unique index makes a
   *  second tick — or a second backend instance — the same day a no-op.
   *  Best-effort, like `enqueueDigest`. */
  async enqueueDaily(params: {
    channelId: string;
    workspaceId: string;
    daily: DailySummaryData;
    localDate: string;
  }): Promise<void> {
    try {
      const msg = buildDailySummaryMessage({
        daily: params.daily,
        workspaceId: params.workspaceId,
      });
      const severity: 'INFO' | 'WARNING' | 'CRITICAL' =
        params.daily.kpi.stillOpen > 0
          ? params.daily.kpi.reachedCritical > 0
            ? 'CRITICAL'
            : 'WARNING'
          : 'INFO';
      await this.prisma.notificationDelivery.createMany({
        data: [
          {
            channelId: params.channelId,
            modelId: null,
            axis: 'MONITORING',
            event: DAILY_SUMMARY_EVENT,
            severity,
            eventKey: `daily:${params.channelId}:${params.localDate}`,
            payload: {
              title: msg.title,
              bodyText: msg.bodyText,
              modelUrl: msg.modelUrl,
              daily: msg.daily,
            } as unknown as PrismaTypes.InputJsonValue,
          },
        ],
        skipDuplicates: true,
      });
    } catch (err) {
      this.log.warn(
        `daily summary enqueue failed for channel ${params.channelId}: ${(err as Error).message}`,
      );
    }
  }

  /** MODEL-SERVE-031. One workspace-digest delivery for ONE channel. No
   *  `NotificationEvent` and no model: the per-model events already exist
   *  (the bell reads those), this row only carries the table. Best-effort
   *  like `enqueueDiscrete` — a failure must never fail the sweep. */
  async enqueueDigest(params: EnqueueDigestParams): Promise<void> {
    try {
      const msg = buildDigestMessage({
        digest: params.digest,
        workspaceId: params.workspaceId,
        at: params.at,
      });
      await this.prisma.notificationDelivery.createMany({
        data: [
          {
            channelId: params.channelId,
            modelId: null,
            axis: 'MONITORING',
            event: MONITORING_DIGEST_EVENT,
            severity: params.severity,
            eventKey: `digest:${params.workspaceId}:${params.eventKeySeed}`,
            payload: {
              title: msg.title,
              bodyText: msg.bodyText,
              modelUrl: msg.modelUrl,
              digest: msg.digest,
            } as unknown as PrismaTypes.InputJsonValue,
          },
        ],
        skipDuplicates: true,
      });
    } catch (err) {
      this.log.warn(
        `digest enqueue failed for channel ${params.channelId}: ${(err as Error).message}`,
      );
    }
  }
  /**
   * A data source going down / coming back, to the enabled channels that
   * subscribed to that event in EVERY workspace the source belongs to (its
   * own, and those of the running models that read from it). No
   * `NotificationEvent` and no model (the bell and the model timeline are per
   * model); like the daily summary this is a delivery only, so
   * `focusModelIds` does not apply.
   *
   * Runs INSIDE the caller's transaction: the caller flips the source's
   * notified state by compare-and-swap first and only then calls this, so a
   * second backend instance cannot send the same notice twice. The keys are
   * fixed for the episode (`dataSourceEventKey`), so a replay is a no-op.
   *
   * "Back online" goes to exactly the channels that were told it went down
   * (and still want "back online"), found by the episode's DOWN key — not by
   * today's workspace list, which may have changed since (a model stopped or
   * moved). Severity is CRITICAL for both, so the answer never needs a lower
   * floor than the message it answers.
   */
  async enqueueDataSourceInTx(
    tx: PrismaTypes.TransactionClient,
    params: {
      notice: DataSourceNotice;
      sourceId: string;
      sourceName: string;
      workspaces: { id: string; name: string }[];
      health: 'CONNECTION_FAILED' | 'FETCH_FAILED' | 'CONNECTED';
      fetchFailingModels: number;
      /** `notifiedDownAt` of the episode — anchors both keys. */
      episodeAt: Date;
      at: Date;
    },
  ): Promise<number> {
    const down = params.notice === 'DOWN';
    const event = down ? DATA_SOURCE_DOWN : DATA_SOURCE_RECOVERED;
    const severity = 'CRITICAL' as const;
    const eventKey = dataSourceEventKey(
      params.sourceId,
      params.notice,
      params.episodeAt,
    );

    let where: PrismaTypes.NotificationChannelWhereInput;
    if (down) {
      if (params.workspaces.length === 0) return 0;
      where = { workspaceId: { in: params.workspaces.map((w) => w.id) } };
    } else {
      const told = await tx.notificationDelivery.findMany({
        where: {
          eventKey: dataSourceEventKey(
            params.sourceId,
            'DOWN',
            params.episodeAt,
          ),
        },
        select: { channelId: true },
      });
      if (told.length === 0) return 0;
      where = { id: { in: [...new Set(told.map((d) => d.channelId))] } };
    }
    const channels = await tx.notificationChannel.findMany({
      where: { ...where, enabled: true, events: { has: event } },
      select: {
        id: true,
        minSeverity: true,
        workspaceId: true,
        workspace: { select: { name: true } },
      },
    });
    const eligible = channels.filter(
      (c) => SEVERITY_RANK[severity] >= SEVERITY_RANK[c.minSeverity],
    );
    if (eligible.length === 0) return 0;

    // One message per workspace: it names the workspace the reader is in.
    const names = new Map(params.workspaces.map((w) => [w.id, w.name]));
    const messages = new Map<
      string,
      ReturnType<typeof buildDataSourceMessage>
    >();
    const messageFor = (workspaceId: string, fallback: string) => {
      let msg = messages.get(workspaceId);
      if (!msg) {
        msg = buildDataSourceMessage({
          notice: params.notice,
          sourceName: params.sourceName,
          workspaceName: names.get(workspaceId) ?? fallback,
          health: params.health,
          fetchFailingModels: params.fetchFailingModels,
          at: params.at,
        });
        messages.set(workspaceId, msg);
      }
      return msg;
    };

    const result = await tx.notificationDelivery.createMany({
      data: eligible.map((c) => ({
        channelId: c.id,
        modelId: null,
        axis: null,
        event,
        severity,
        eventKey,
        payload: messageFor(
          c.workspaceId,
          c.workspace?.name ?? '',
        ) as unknown as PrismaTypes.InputJsonValue,
      })),
      skipDuplicates: true,
    });
    return result.count;
  }
}
