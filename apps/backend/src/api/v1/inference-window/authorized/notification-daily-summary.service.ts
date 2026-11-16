import {
  Injectable,
  Logger,
  OnApplicationShutdown,
  OnModuleInit,
} from '@nestjs/common';
import { PrismaService } from '@softsensor/prisma';
import { env } from '@/config/env.config';
import { plantDate } from '@/lib/plant-time';
import {
  buildDailySummaryData,
  DAILY_PROBLEM_KINDS,
  DAILY_SUMMARY_EVENT,
} from '@/lib/notification-daily-summary';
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
    } finally {
      this.running = false;
    }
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

    const daily = buildDailySummaryData({
      workspaceName: channel.workspace.name,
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
    await this.outbox.enqueueDaily({
      channelId: channel.id,
      workspaceId: channel.workspaceId,
      daily,
      localDate,
    });
  }
}
