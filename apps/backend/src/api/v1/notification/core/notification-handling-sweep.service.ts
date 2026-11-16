import {
  Injectable,
  Logger,
  OnApplicationShutdown,
  OnModuleInit,
} from '@nestjs/common';
import { PrismaService } from '@softsensor/prisma';
import { env } from '@/config/env.config';
import { parseMetrics, statusWord } from '@/lib/notification-digest';
import { notificationHeadline } from '@/lib/notification-headline';
import { playbookFor } from '@/lib/notification-playbook';
import { NotificationOutboxService } from './notification-outbox.service';

const SWEEP_MS = 60_000;

/** The alert kind channels subscribed to, for the current status word. */
const KIND_FOR_WORD: Record<string, string> = {
  alert: 'MONITORING_ALERT',
  warning: 'MONITORING_WARNING',
  frozen: 'SENSOR_FROZEN',
};
const SEVERITY_FOR_WORD: Record<string, 'WARNING' | 'CRITICAL'> = {
  alert: 'CRITICAL',
  warning: 'WARNING',
  frozen: 'WARNING',
};

/**
 * MODEL-HEALTH-V2. Ends shelves and plant maintenance windows that ran out,
 * and tells the channels once when the problem they silenced is still
 * there — a silence must never quietly become permanent.
 */
@Injectable()
export class NotificationHandlingSweepService
  implements OnModuleInit, OnApplicationShutdown
{
  private readonly log = new Logger(NotificationHandlingSweepService.name);
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly outbox: NotificationOutboxService,
  ) {}

  onModuleInit() {
    if (env.NOTIFY_EVAL_INTERVAL_MS <= 0) return;
    this.timer = setInterval(() => void this.tick(), SWEEP_MS).unref();
  }

  onApplicationShutdown() {
    if (this.timer) clearInterval(this.timer);
  }

  async tick(now = new Date()): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      await this.endShelves(now);
      await this.endMaintenance(now);
    } catch (err) {
      this.log.warn(`handling sweep failed: ${(err as Error).message}`);
    } finally {
      this.running = false;
    }
  }

  private async endShelves(now: Date) {
    const due = await this.prisma.modelHealthShelve.findMany({
      where: { endedAt: null, endsAt: { lte: now } },
      select: {
        id: true,
        modelId: true,
        scope: true,
        category: true,
        endsAt: true,
      },
      take: 100,
    });
    for (const s of due) {
      // Claim it first: a second instance running the same sweep sees
      // count 0 and sends nothing.
      const claimed = await this.prisma.modelHealthShelve.updateMany({
        where: { id: s.id, endedAt: null },
        data: { endedAt: s.endsAt, endReason: 'expired' },
      });
      if (claimed.count === 0) continue;
      await this.notifyIfStillProblem(
        s.modelId,
        'SHELVE_ENDED',
        `shelve:${s.id}`,
        now,
        (category) => s.scope === 'ALL' || category === s.category,
      );
    }
  }

  private async endMaintenance(now: Date) {
    const due = await this.prisma.plantMaintenanceWindow.findMany({
      where: { endedAt: null, endsAt: { lte: now } },
      select: { id: true, plantId: true, endsAt: true },
      take: 50,
    });
    for (const w of due) {
      const claimed = await this.prisma.plantMaintenanceWindow.updateMany({
        where: { id: w.id, endedAt: null },
        data: { endedAt: w.endsAt },
      });
      if (claimed.count === 0) continue;
      const models = await this.prisma.model.findMany({
        where: { nodes: { planId: w.plantId } },
        select: { id: true },
      });
      for (const m of models) {
        await this.notifyIfStillProblem(
          m.id,
          'MAINTENANCE_ENDED',
          `maintenance:${w.id}`,
          now,
          () => true,
        );
      }
    }
  }

  private async notifyIfStillProblem(
    modelId: string,
    kind: 'SHELVE_ENDED' | 'MAINTENANCE_ENDED',
    seed: string,
    now: Date,
    covers: (category: string) => boolean,
  ) {
    const state = await this.prisma.modelAlertState.findUnique({
      where: { modelId_axis: { modelId, axis: 'MONITORING' } },
      select: {
        status: true,
        reason: true,
        metrics: true,
        model: {
          select: {
            name: true,
            workspace: { select: { id: true, name: true } },
          },
        },
      },
    });
    if (!state) return;
    const word = statusWord(
      state.status,
      parseMetrics(state.metrics)?.statusWord ?? null,
    );
    const channelEvent = word ? KIND_FOR_WORD[word] : undefined;
    if (!word || !channelEvent) return;
    const category = playbookFor({
      kind: channelEvent,
      reason: state.reason,
      toStatus: word,
    }).category;
    if (!covers(category)) return;

    const title = notificationHeadline({
      kind,
      modelName: state.model.name,
      toStatus: word,
    }).headline;
    await this.outbox.enqueueDiscrete({
      workspaceId: state.model.workspace.id,
      modelId,
      modelName: state.model.name,
      workspaceName: state.model.workspace.name,
      axis: 'MONITORING',
      event: kind,
      channelEvent,
      severity: SEVERITY_FOR_WORD[word] ?? 'WARNING',
      title,
      detail: title,
      toStatus: word,
      reason: state.reason,
      at: now,
      eventKeySeed: seed,
    });
  }
}
