import {
  Injectable,
  Logger,
  OnApplicationShutdown,
  OnModuleInit,
} from '@nestjs/common';
import { PrismaService } from '@softsensor/prisma';
import { env } from '@/config/env.config';

/**
 * MODEL-SERVE-022-T02-addendum. Events are history in Postgres, so they are
 * bounded — same rule MODEL-SERVE-008-T02 states: "a rate and its retention
 * are decided together." Own sweep, same `.unref()` shape as every other
 * sweep in this feature; deletes `NotificationEvent` rows older than
 * `NOTIFY_EVENT_RETENTION_DAYS` (user decision, 2026-09-29: 90). Deliveries
 * cascade with their event (schema `onDelete: Cascade`); nothing else reads
 * a deleted event, since the bell always queries live rows.
 */
@Injectable()
export class NotificationRetentionService
  implements OnModuleInit, OnApplicationShutdown
{
  private readonly log = new Logger(NotificationRetentionService.name);
  private timer: NodeJS.Timeout | null = null;
  private sweeping = false;

  constructor(private readonly prisma: PrismaService) {}

  onModuleInit() {
    if (env.NOTIFY_RETENTION_SWEEP_INTERVAL_MS <= 0) {
      this.log.log('notification retention sweep disabled (interval <= 0)');
      return;
    }
    this.timer = setInterval(
      () => void this.sweep(),
      env.NOTIFY_RETENTION_SWEEP_INTERVAL_MS,
    ).unref();
    this.log.log(
      `notification retention sweep scheduled every ${env.NOTIFY_RETENTION_SWEEP_INTERVAL_MS}ms, retaining ${env.NOTIFY_EVENT_RETENTION_DAYS}d`,
    );
  }

  onApplicationShutdown() {
    if (this.timer) clearInterval(this.timer);
  }

  async sweep(): Promise<void> {
    if (this.sweeping) return;
    this.sweeping = true;
    try {
      // Independent: one failing (or switched off) must not skip the other.
      await this.sweepNotifications();
      await this.sweepDailySummaries();
      await this.sweepWorkspaceLog();
    } finally {
      this.sweeping = false;
    }
  }

  private async sweepNotifications(): Promise<void> {
    try {
      if (env.NOTIFY_EVENT_RETENTION_DAYS <= 0) return;
      const cutoff = new Date(
        Date.now() - env.NOTIFY_EVENT_RETENTION_DAYS * 24 * 60 * 60 * 1000,
      );
      const result = await this.prisma.notificationEvent.deleteMany({
        where: { createdAt: { lt: cutoff } },
      });
      if (result.count > 0) {
        this.log.log(`retention sweep deleted ${result.count} event(s)`);
      }
      // The bell's platform activity ages out on the same rule (its
      // dismissals cascade with it).
      const activity = await this.prisma.activityEvent.deleteMany({
        where: { createdAt: { lt: cutoff } },
      });
      if (activity.count > 0) {
        this.log.log(
          `retention sweep deleted ${activity.count} activity event(s)`,
        );
      }
    } catch (err) {
      this.log.warn(`retention sweep failed: ${(err as Error).message}`);
    }
  }

  /** The Summary tab's daily snapshots: their own window (a calendar year
   *  back, and some), so a Year view has its days. */
  private async sweepDailySummaries(): Promise<void> {
    try {
      if (env.DAILY_SUMMARY_RETENTION_DAYS <= 0) return;
      const cutoff = new Date(
        Date.now() - env.DAILY_SUMMARY_RETENTION_DAYS * 24 * 60 * 60 * 1000,
      );
      const summaries = await this.prisma.dailySummarySnapshot.deleteMany({
        where: { createdAt: { lt: cutoff } },
      });
      if (summaries.count > 0) {
        this.log.log(
          `retention sweep deleted ${summaries.count} daily summary snapshot(s)`,
        );
      }
    } catch (err) {
      this.log.warn(
        `daily summary retention sweep failed: ${(err as Error).message}`,
      );
    }
  }

  /** The workspace Activity log is audit evidence: its own, longer window. */
  private async sweepWorkspaceLog(): Promise<void> {
    try {
      if (env.WORKSPACE_LOG_RETENTION_DAYS <= 0) return;
      const cutoff = new Date(
        Date.now() - env.WORKSPACE_LOG_RETENTION_DAYS * 24 * 60 * 60 * 1000,
      );
      const logs = await this.prisma.workspaceLog.deleteMany({
        where: { createdAt: { lt: cutoff } },
      });
      if (logs.count > 0) {
        this.log.log(
          `retention sweep deleted ${logs.count} workspace log row(s)`,
        );
      }
    } catch (err) {
      this.log.warn(
        `workspace log retention sweep failed: ${(err as Error).message}`,
      );
    }
  }
}
