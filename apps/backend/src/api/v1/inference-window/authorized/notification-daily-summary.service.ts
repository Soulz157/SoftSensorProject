import {
  Injectable,
  Logger,
  OnApplicationShutdown,
  OnModuleInit,
} from '@nestjs/common';
import { PrismaService, type PrismaTypes } from '@softsensor/prisma';
import { AppException } from '@softsensor/common';
import { env } from '@/config/env.config';
import { plantDate } from '@/lib/plant-time';
import {
  buildDailySummaryData,
  type DailySummaryData,
  DAILY_PROBLEM_KINDS,
  DAILY_SUMMARY_EVENT,
} from '@/lib/notification-daily-summary';
import { recordActivity } from '@/lib/activity';
import { ACTIVITY } from '@/lib/activity-events';
import { NotificationOutboxService } from '@/api/v1/notification/core/notification-outbox.service';

/** How often the sweep checks whether today's summary is due. The send
 *  itself happens once per channel per plant-local day. */
const TICK_MS = 15 * 60 * 1000;
const WINDOW_MS = 24 * 60 * 60 * 1000;

/**
 * Layer 1 daily summary: once a day, after NOTIFY_DAILY_SUMMARY_HOUR
 * (plant-local, Bangkok), every enabled channel subscribed to
 * `DAILY_SUMMARY` gets one Teams / e-mail table of the models that alerted
 * in the last 24 h — or a short "all clear". Same `setInterval(...).unref()`
 * shape as `NotificationEvaluatorService`; no queue infrastructure.
 *
 * Exactly-once per channel per day comes from the delivery row's
 * `eventKey` (`daily:<channel>:<local date>`) under the existing
 * `(channelId, eventKey)` unique index — a later tick, a restart or a
 * second backend instance writes nothing new. It only WRITES the outbox
 * row; `NotificationDeliveryService` sends it like any other delivery.
 *
 * The same tick also writes the IN-APP summary: one `DailySummarySnapshot`
 * per workspace that has a running model (quiet days included), keyed
 * `(workspaceId, local date)`, plus a bell row when something alerted. It
 * does not depend on any channel existing — workspaces without one are
 * exactly who it is for — and has its own try/catch, so neither path can
 * stop the other.
 */
@Injectable()
export class NotificationDailySummaryService
  implements OnModuleInit, OnApplicationShutdown
{
  private readonly log = new Logger(NotificationDailySummaryService.name);
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly outbox: NotificationOutboxService,
  ) {}

  onModuleInit() {
    const hour = env.NOTIFY_DAILY_SUMMARY_HOUR;
    if (!Number.isInteger(hour) || hour < 0 || hour > 23) {
      this.log.log('daily summary disabled (NOTIFY_DAILY_SUMMARY_HOUR < 0)');
      return;
    }
    this.timer = setInterval(() => void this.tick(), TICK_MS).unref();
    this.log.log(`daily summary scheduled after ${hour}:00 plant time`);
  }

  onApplicationShutdown() {
    if (this.timer) clearInterval(this.timer);
  }

  async tick(now: Date = new Date()): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      const { date, hour } = plantDate(now);
      if (hour < env.NOTIFY_DAILY_SUMMARY_HOUR) return;
      // Independent: a failing channel sweep must not skip the in-app one.
      await this.sweepChannels(date, now);
      await this.sweepInApp(date, now);
    } finally {
      this.running = false;
    }
  }

  private async sweepChannels(date: string, now: Date): Promise<void> {
    try {
      const channels = await this.prisma.notificationChannel.findMany({
        where: { enabled: true, events: { has: DAILY_SUMMARY_EVENT } },
        select: {
          id: true,
          workspaceId: true,
          focusModelIds: true,
          workspace: { select: { name: true } },
        },
      });
      if (channels.length === 0) return;

      // Skip the channels already done today before building anything.
      const keys = channels.map((c) => `daily:${c.id}:${date}`);
      const done = await this.prisma.notificationDelivery.findMany({
        where: { eventKey: { in: keys } },
        select: { eventKey: true },
      });
      const sent = new Set(done.map((d) => d.eventKey));

      for (const channel of channels) {
        if (sent.has(`daily:${channel.id}:${date}`)) continue;
        try {
          await this.sendOne(channel, date, now);
        } catch (err) {
          this.log.warn(
            `daily summary failed for channel ${channel.id}: ${(err as Error).message}`,
          );
        }
      }
    } catch (err) {
      this.log.warn(`daily summary sweep failed: ${(err as Error).message}`);
    }
  }

  /**
   * The in-app summary: every live workspace with at least one enabled
   * schedule, whether or not it has a channel. The snapshot is the
   * exactly-once guard (`(workspaceId, localDate)` unique): `createMany`
   * with `skipDuplicates` writes nothing on a later tick, a restart or a
   * second instance — and the bell row is only written by whoever actually
   * created the snapshot.
   */
  private async sweepInApp(date: string, now: Date): Promise<void> {
    try {
      const schedules = await this.prisma.inferenceSchedule.findMany({
        where: {
          enabled: true,
          model: { workspace: { deletedAt: null } },
        },
        select: {
          modelId: true,
          model: {
            select: {
              name: true,
              workspaceId: true,
              workspace: { select: { name: true } },
            },
          },
        },
      });
      const byWorkspace = new Map<
        string,
        {
          name: string;
          models: { modelId: string; model: { name: string } }[];
        }
      >();
      for (const s of schedules) {
        const ws = byWorkspace.get(s.model.workspaceId) ?? {
          name: s.model.workspace.name,
          models: [],
        };
        ws.models.push({ modelId: s.modelId, model: { name: s.model.name } });
        byWorkspace.set(s.model.workspaceId, ws);
      }
      if (byWorkspace.size === 0) return;

      const done = await this.prisma.dailySummarySnapshot.findMany({
        where: {
          localDate: date,
          workspaceId: { in: [...byWorkspace.keys()] },
        },
        select: { workspaceId: true },
      });
      const doneIds = new Set(done.map((d) => d.workspaceId));

      for (const [workspaceId, ws] of byWorkspace) {
        if (doneIds.has(workspaceId)) continue;
        try {
          await this.saveInApp(workspaceId, ws, date, now);
        } catch (err) {
          this.log.warn(
            `in-app daily summary failed for workspace ${workspaceId}: ${(err as Error).message}`,
          );
        }
      }
    } catch (err) {
      this.log.warn(
        `in-app daily summary sweep failed: ${(err as Error).message}`,
      );
    }
  }

  private async saveInApp(
    workspaceId: string,
    ws: {
      name: string;
      models: { modelId: string; model: { name: string } }[];
    },
    localDate: string,
    now: Date,
  ): Promise<void> {
    const daily = await this.gather(ws.name, ws.models, now);
    const created = await this.prisma.dailySummarySnapshot.createMany({
      data: [
        {
          workspaceId,
          localDate,
          data: daily as unknown as PrismaTypes.InputJsonValue,
        },
      ],
      skipDuplicates: true,
    });
    // Someone else wrote today's snapshot first: the bell row is theirs.
    if (created.count === 0) return;
    // A quiet day gets a snapshot (the detail page says "all clear") but no
    // bell row: the bell stays silent when nothing is wrong.
    if (daily.kpi.alerted === 0) return;
    await recordActivity(this.prisma, [
      {
        kind: ACTIVITY.DAILY_SUMMARY,
        audience: 'WORKSPACE',
        workspaceId,
        payload: {
          workspaceName: ws.name,
          localDate,
          watched: daily.kpi.watched,
          alerted: daily.kpi.alerted,
          stillOpen: daily.kpi.stillOpen,
        },
        dedupeKey: `daily:${workspaceId}:${localDate}`,
      },
    ]);
  }

  /**
   * "Send test": build today's in-app summary NOW, from live data, and put
   * its bell row in front of the workspace's members (marked "Test ·").
   * Owner, non-Viewer members and admins only. It REPLACES today's snapshot
   * — so a test before 08:00 means the real sweep skips this workspace for
   * today (the snapshot is its exactly-once guard) — and the bell row has a
   * one-off key, so it can be sent again and again.
   */
  async sendTest(
    user: Auth.UserPayload,
    workspaceId: string,
    now: Date = new Date(),
  ) {
    const ws = await this.prisma.workspace.findFirst({
      where: {
        id: workspaceId,
        deletedAt: null,
        ...(user.role === 'ADMIN'
          ? {}
          : {
              OR: [
                { ownerId: user.id },
                { members: { some: { userId: user.id } } },
              ],
            }),
      },
      select: {
        name: true,
        ownerId: true,
        members: { where: { userId: user.id }, select: { role: true } },
      },
    });
    // 404, not 403: never confirm a workspace the caller cannot see.
    if (!ws) {
      throw new AppException({
        statusCode: 404,
        message: 'Workspace not found',
        type: 'ERROR',
      });
    }
    const canSend =
      user.role === 'ADMIN' ||
      ws.ownerId === user.id ||
      ws.members.some((m) => m.role !== 'VIEWER');
    if (!canSend) {
      throw new AppException({
        statusCode: 403,
        message: 'Viewers cannot send a test summary',
        type: 'ERROR',
      });
    }
    const schedules = await this.prisma.inferenceSchedule.findMany({
      where: { enabled: true, model: { workspaceId } },
      select: { modelId: true, model: { select: { name: true } } },
    });
    if (schedules.length === 0) {
      throw new AppException({
        statusCode: 409,
        message: 'No model is running in this workspace',
        type: 'ERROR',
      });
    }

    const localDate = plantDate(now).date;
    const daily = await this.gather(ws.name, schedules, now);
    const data = daily as unknown as PrismaTypes.InputJsonValue;
    await this.prisma.dailySummarySnapshot.upsert({
      where: { workspaceId_localDate: { workspaceId, localDate } },
      create: { workspaceId, localDate, data },
      update: { data, createdAt: now },
    });
    await recordActivity(this.prisma, [
      {
        kind: ACTIVITY.DAILY_SUMMARY,
        audience: 'WORKSPACE',
        workspaceId,
        payload: {
          workspaceName: ws.name,
          localDate,
          watched: daily.kpi.watched,
          alerted: daily.kpi.alerted,
          stillOpen: daily.kpi.stillOpen,
          test: true,
        },
        dedupeKey: `daily-test:${workspaceId}:${now.getTime()}`,
      },
    ]);
    return {
      statusCode: 200,
      message: 'Test daily summary sent',
      type: 'SUCCESS' as const,
      data: { date: localDate, alerted: daily.kpi.alerted },
    };
  }

  private async sendOne(
    channel: {
      id: string;
      workspaceId: string;
      focusModelIds: string[];
      workspace: { name: string };
    },
    localDate: string,
    now: Date,
  ): Promise<void> {
    // Watched = focus models with monitoring switched on — the same "M" the
    // realtime digest counts.
    const schedules = await this.prisma.inferenceSchedule.findMany({
      where: { enabled: true, modelId: { in: channel.focusModelIds } },
      select: { modelId: true, model: { select: { name: true } } },
    });
    if (schedules.length === 0) return;
    const daily = await this.gather(channel.workspace.name, schedules, now);
    await this.outbox.enqueueDaily({
      channelId: channel.id,
      workspaceId: channel.workspaceId,
      daily,
      localDate,
    });
  }

  /** One source of truth for "what alerted in the last 24 h" — the channel
   *  summary and the in-app one differ only in WHICH models they pass. */
  private async gather(
    workspaceName: string,
    schedules: { modelId: string; model: { name: string } }[],
    now: Date,
  ): Promise<DailySummaryData> {
    const watched = schedules.map((s) => s.modelId);
    const windowStart = new Date(now.getTime() - WINDOW_MS);

    const [events, states] = await Promise.all([
      this.prisma.notificationEvent.findMany({
        where: {
          modelId: { in: watched },
          kind: { in: [...DAILY_PROBLEM_KINDS] },
          createdAt: { gte: windowStart, lte: now },
        },
        select: { modelId: true, kind: true, reason: true, createdAt: true },
      }),
      this.prisma.modelAlertState.findMany({
        where: { modelId: { in: watched }, axis: 'MONITORING' },
        select: { modelId: true, status: true, metrics: true },
      }),
    ]);

    return buildDailySummaryData({
      workspaceName,
      models: schedules.map((s) => ({
        modelId: s.modelId,
        modelName: s.model.name,
      })),
      events,
      states,
      legend: {
        outOfRangeWarnPct: env.INPUT_DRIFT_OUT_OF_RANGE_WARN_PCT,
        outOfRangeCriticalPct: env.INPUT_DRIFT_OUT_OF_RANGE_CRITICAL_PCT,
      },
      windowStart,
      windowEnd: now,
    });
  }
}
