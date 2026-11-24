import { Injectable } from '@nestjs/common';
import { PrismaService } from '@softsensor/prisma';
import { ModelEvaluationAccessService } from '@/api/v1/model-evaluation/authorized/model-evaluation-access.service';
import { buildHealthTimeline } from '@/lib/model-health-timeline';
import { activeWindowWhere } from '../core/notification-handling';
import {
  ModelHealthAuthorizedService,
  personName,
} from './model-health.authorized.service';
import { driftThresholds } from '@/lib/input-range-drift';
import { parseMetrics, statusWord } from '@/lib/notification-digest';
import {
  notificationHeadline,
  VERSIONED_KINDS,
} from '@/lib/notification-headline';
import {
  diagnose,
  parseEvidence,
  playbookFor,
  type HealthEvidence,
} from '@/lib/notification-playbook';

/** Enough history for a few months of a busy model; older rows are
 *  reported as `truncated` rather than silently dropped. */
const MAX_EVENTS = 300;

/** The problem kind a current status word reads as, for its playbook. */
const KIND_FOR_WORD: Record<string, string> = {
  alert: 'MONITORING_ALERT',
  warning: 'MONITORING_WARNING',
  frozen: 'SENSOR_FROZEN',
  offline: 'MONITORING_ALERT',
};

/**
 * MODEL-HEALTH-TIMELINE. One model's notification history told as episodes,
 * plus a "right now" card from its live alert state. Read access is the
 * monitoring rule (`ModelEvaluationAccessService.assertRead`), the same one
 * the Monitoring tab's own data already sits behind — this section renders
 * inside that tab.
 */
@Injectable()
export class NotificationTimelineAuthorizedService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: ModelEvaluationAccessService,
    private readonly health: ModelHealthAuthorizedService,
  ) {}

  async getModelTimelineService(modelId: string, user: Auth.UserPayload) {
    await this.access.assertRead(modelId, user);
    const thresholds = driftThresholds();

    const [model, events, state] = await Promise.all([
      this.prisma.model.findUnique({
        where: { id: modelId },
        select: { name: true },
      }),
      this.prisma.notificationEvent.findMany({
        where: { modelId },
        orderBy: { createdAt: 'desc' },
        take: MAX_EVENTS + 1,
        select: {
          id: true,
          kind: true,
          severity: true,
          fromStatus: true,
          toStatus: true,
          reason: true,
          createdAt: true,
          payload: true,
        },
      }),
      this.prisma.modelAlertState.findUnique({
        where: { modelId_axis: { modelId, axis: 'MONITORING' } },
        select: {
          status: true,
          reason: true,
          frozenColumns: true,
          metrics: true,
          updatedAt: true,
        },
      }),
    ]);
    const modelName = model?.name ?? 'Model';
    const truncated = events.length > MAX_EVENTS;

    const entries = buildHealthTimeline(
      events.slice(0, MAX_EVENTS).map((e) => {
        const payload =
          e.payload &&
          typeof e.payload === 'object' &&
          !Array.isArray(e.payload)
            ? (e.payload as Record<string, unknown>)
            : {};
        const worded = notificationHeadline({
          kind: e.kind,
          modelName,
          fromStatus: e.fromStatus,
          toStatus: e.toStatus,
        });
        // Same rule as the bell: a promote/rollback/retrain keeps its stored
        // title, because its version number lives only there.
        const headline =
          VERSIONED_KINDS.has(e.kind) && typeof payload.title === 'string'
            ? payload.title
            : worded.headline;
        return {
          id: e.id,
          kind: e.kind,
          severity: e.severity,
          fromStatus: e.fromStatus,
          toStatus: e.toStatus,
          reason: e.reason,
          createdAt: e.createdAt,
          headline,
          hint: worded.hint,
          evidence: parseEvidence(payload.evidence),
        };
      }),
      thresholds,
    );

    const now = state ? this.nowCard(state, thresholds) : null;
    // An episode closes on a recovery event, but some exits are silent (a
    // model stopped mid-alert goes ALERT → OFF with no notification). When
    // the live state is no longer a problem, the episode is over.
    const stillProblem =
      now !== null && now.statusWord !== null && now.statusWord !== 'offline';
    if (now !== null && !stillProblem) {
      for (const e of entries) {
        if (e.type === 'episode' && e.open) e.open = false;
      }
    }

    // MODEL-HEALTH-V2. Who handled what: acknowledgements and notes keyed by
    // episode, shelves by time, plus what is active right now.
    const [acks, notes, shelves, plant] = await Promise.all([
      this.prisma.modelHealthAck.findMany({
        where: { modelId },
        select: {
          episodeEventId: true,
          createdAt: true,
          closedAt: true,
          user: { select: { firstName: true, lastName: true } },
        },
      }),
      this.prisma.modelHealthNote.findMany({
        where: { modelId },
        orderBy: { createdAt: 'asc' },
        take: 500,
        select: {
          id: true,
          episodeEventId: true,
          body: true,
          createdAt: true,
          user: { select: { firstName: true, lastName: true } },
        },
      }),
      this.prisma.modelHealthShelve.findMany({
        where: { modelId },
        orderBy: { createdAt: 'desc' },
        take: 50,
        select: {
          reason: true,
          scope: true,
          category: true,
          createdAt: true,
          endsAt: true,
          endedAt: true,
          endReason: true,
          user: { select: { firstName: true, lastName: true } },
        },
      }),
      this.prisma.model.findUnique({
        where: { id: modelId },
        select: { workspaceId: true, nodes: { select: { planId: true } } },
      }),
    ]);
    const canManage = plant
      ? await this.health.canManage(plant.workspaceId, user)
      : false;
    const nowAt = new Date();
    const plantId = plant?.nodes?.planId ?? null;
    const maintenance = plantId
      ? await this.prisma.plantMaintenanceWindow.findFirst({
          where: activeWindowWhere(plantId, nowAt),
          orderBy: { endsAt: 'desc' },
          select: {
            reason: true,
            endsAt: true,
            user: { select: { firstName: true, lastName: true } },
          },
        })
      : null;

    const ackByEpisode = new Map(acks.map((a) => [a.episodeEventId, a]));
    const shelveView = shelves.map((s) => ({
      by: personName(s.user),
      at: s.createdAt.toISOString(),
      until: (s.endedAt ?? s.endsAt).toISOString(),
      reason: s.reason,
      scope: s.scope,
      category: s.category,
      endReason: s.endReason,
      active: s.endedAt === null && s.endsAt > nowAt,
    }));
    const enriched = entries.map((e) => {
      const ack = e.episodeIds
        .map((id) => ackByEpisode.get(id))
        .filter((a) => a !== undefined)
        .pop();
      const start = Date.parse(e.startedAt);
      const end = e.open ? nowAt.getTime() : Date.parse(e.lastAt);
      return {
        ...e,
        ack: ack
          ? { by: personName(ack.user), at: ack.createdAt.toISOString() }
          : null,
        notes: notes
          .filter((n) => e.episodeIds.includes(n.episodeEventId))
          .map((n) => ({
            id: n.id,
            by: personName(n.user),
            at: n.createdAt.toISOString(),
            body: n.body,
          })),
        shelves:
          e.type === 'episode'
            ? shelveView.filter((s) => {
                const at = Date.parse(s.at);
                return at >= start && at <= end;
              })
            : [],
      };
    });
    const activeAck = acks.find((a) => a.closedAt === null);
    const activeShelve = shelveView.find((s) => s.active) ?? null;

    return {
      statusCode: 200,
      message: 'Feed fetched',
      type: 'SUCCESS' as const,
      data: {
        now,
        entries: enriched,
        truncated,
        canManage,
        // What an acknowledge / shelve would attach to; null = nothing to
        // act on (normal, offline, or a problem with no recorded episode).
        openEpisodeId: stillProblem
          ? (entries
              .find((e) => e.type === 'episode' && e.open)
              ?.episodeIds.slice(-1)[0] ?? null)
          : null,
        handling: {
          ack:
            activeAck && stillProblem
              ? {
                  by: personName(activeAck.user),
                  at: activeAck.createdAt.toISOString(),
                }
              : null,
          shelve: activeShelve,
          maintenance: maintenance
            ? {
                by: personName(maintenance.user),
                until: maintenance.endsAt.toISOString(),
                reason: maintenance.reason,
              }
            : null,
        },
      },
    };
  }

  private nowCard(
    state: {
      status: string;
      reason: string | null;
      frozenColumns: string[];
      metrics: unknown;
      updatedAt: Date;
    },
    thresholds: ReturnType<typeof driftThresholds>,
  ) {
    const metrics = parseMetrics(state.metrics);
    const word = statusWord(state.status, metrics?.statusWord ?? null);
    const evidence: HealthEvidence | null = metrics
      ? {
          worstColumn: metrics.worstColumn,
          maxOutOfRangePct: metrics.maxOutOfRangePct,
          sdRatio: metrics.sdRatio,
          warnSd: metrics.warnSd,
          criticalSd: metrics.criticalSd,
          sdStatus: metrics.sdStatus,
          frozenColumns: state.frozenColumns,
        }
      : null;
    const playbook = word
      ? playbookFor({
          kind: KIND_FOR_WORD[word] ?? 'MONITORING_ALERT',
          reason: state.reason,
          toStatus: word,
        })
      : null;
    return {
      /** null = normal. */
      statusWord: word,
      since: metrics?.statusSince ?? null,
      reason: state.reason,
      playbook,
      evidence,
      // No verdict while the model is not running: its numbers are stale.
      diagnosis:
        playbook?.category === 'not-running'
          ? null
          : diagnose(evidence, thresholds),
      checkedAt: state.updatedAt.toISOString(),
    };
  }
}
