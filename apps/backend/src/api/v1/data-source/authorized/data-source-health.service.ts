import {
  Injectable,
  Logger,
  OnApplicationShutdown,
  OnModuleInit,
} from '@nestjs/common';
import { PrismaService, type PrismaTypes } from '@softsensor/prisma';
import { env } from '@/config/env.config';
import { dataSourceAccessWhere } from '@/lib/data-source-access';
import {
  classifyDataSourceHealth,
  freshProbeStatus,
  FETCH_FAILURE_STREAK,
  isFetchFailing,
  PROBED_SOURCE_TYPES,
  type DataSourceHealth,
} from '@/lib/data-source-health';
import {
  decideDataSourceNotice,
  needsQuietReset,
  type DataSourceNotice,
} from '@/lib/data-source-notify';
import { NotificationOutboxService } from '../../notification/core/notification-outbox.service';
import { DataSourceConnectService } from './data-source.connect.service';

/** First probe shortly after boot, so the map is not UNKNOWN for 15 min. */
const FIRST_PROBE_DELAY_MS = 30_000;

/** Every source the background probe and its notices look after. */
const SHARED_SOURCES: PrismaTypes.DataSourceWhereInput = {
  workspaceId: { not: null },
  workspace: { deletedAt: null },
  type: { in: [...PROBED_SOURCE_TYPES] },
};

export interface DataSourceHealthRow {
  id: string;
  name: string;
  type: string;
  workspaceId: string;
  health: DataSourceHealth;
  /** Last connection check, ISO; null = never checked. */
  checkedAt: string | null;
  /** Last check that connected, ISO; null = never connected. */
  lastOkAt: string | null;
  /** Deployed models reading from this source whose fetch is failing. */
  fetchFailingModels: number;
}

/**
 * Keeps every data source shared to a workspace checked, and answers "is
 * this workspace's data flowing?" for the Overview map.
 *
 * The probe is the connector's own Test Connection (no new python route), on
 * the same `setInterval(...).unref()` shape the other background ticks use —
 * no queue. Sources are probed one at a time so a plant's PI server never
 * sees a burst. Private sources (no workspace) are never probed: nobody but
 * their creator could see the result.
 */
@Injectable()
export class DataSourceHealthService
  implements OnModuleInit, OnApplicationShutdown
{
  private readonly logger = new Logger(DataSourceHealthService.name);
  private timer: ReturnType<typeof setInterval> | null = null;
  private firstRun: ReturnType<typeof setTimeout> | null = null;
  private probing = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly connect: DataSourceConnectService,
    private readonly outbox: NotificationOutboxService,
  ) {}

  onModuleInit(): void {
    const intervalMs = env.DATA_SOURCE_PROBE_INTERVAL_MS;
    if (intervalMs <= 0) {
      this.logger.log(
        'Data source probe disabled (DATA_SOURCE_PROBE_INTERVAL_MS <= 0).',
      );
      return;
    }
    this.firstRun = setTimeout(
      () => void this.probeAll(),
      FIRST_PROBE_DELAY_MS,
    );
    this.firstRun.unref();
    this.timer = setInterval(() => void this.probeAll(), intervalMs);
    this.timer.unref();
    this.logger.log(`Data source probe scheduled every ${intervalMs}ms.`);
  }

  onApplicationShutdown(): void {
    if (this.firstRun) clearTimeout(this.firstRun);
    if (this.timer) clearInterval(this.timer);
    this.firstRun = null;
    this.timer = null;
  }

  async probeAll(): Promise<void> {
    // A slow PI can make one pass outlast the interval; never overlap.
    if (this.probing) return;
    this.probing = true;
    try {
      // Only sources a running model reads from. An idle source is neither
      // probed nor alerted on (it reads "Not monitored"); the preflight at
      // deploy time is what checks it before a model starts on it.
      const watched = new Set(
        (await this.enabledSchedules()).map((s) => s.sourceId),
      );
      const rows = watched.size
        ? await this.prisma.dataSource.findMany({
            where: { AND: [SHARED_SOURCES, { id: { in: [...watched] } }] },
          })
        : [];
      let failed = 0;
      for (const row of rows) {
        // One bad row (deleted mid-pass, a DB hiccup) must not skip the rest.
        try {
          if (!(await this.connect.probeSourceRow(row))) failed += 1;
        } catch (err) {
          failed += 1;
          this.logger.warn(
            `Data source probe failed for ${row.id}: ${err instanceof Error ? err.message : String(err)}`,
          );
        }
      }
      this.logger.log(
        rows.length > 0
          ? `Data source probe: ${rows.length - failed}/${rows.length} connected.`
          : 'Data source probe: no monitored sources (no enabled inference schedule reads from a shared source).',
      );
      await this.notifyTransitions();
    } catch (err) {
      this.logger.warn(
        `Data source probe pass failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    } finally {
      this.probing = false;
    }
  }

  /**
   * Health of every probed-type source shared to a workspace the user can
   * see. Never returns host, username, config or the secret — the map needs
   * a name and a verdict, nothing a teammate isn't already shown.
   */
  async listHealthService(userId: string) {
    const verdicts = await this.loadVerdicts({
      AND: [dataSourceAccessWhere(userId), SHARED_SOURCES],
    });
    const data: DataSourceHealthRow[] = verdicts.map((v) => ({
      id: v.id,
      name: v.name,
      type: v.type,
      workspaceId: v.workspaceId,
      health: v.health,
      checkedAt: v.checkedAt?.toISOString() ?? null,
      lastOkAt: v.lastOkAt?.toISOString() ?? null,
      fetchFailingModels: v.fetchFailingModels,
    }));
    return {
      statusCode: 200,
      message: 'Data source health fetched successfully',
      type: 'SUCCESS' as const,
      data,
    };
  }

  /**
   * THE one verdict per source, for the page the user reads and for the
   * message a channel gets — so they can never disagree.
   */
  private async loadVerdicts(where: PrismaTypes.DataSourceWhereInput) {
    const sources = await this.prisma.dataSource.findMany({
      where,
      select: {
        id: true,
        name: true,
        type: true,
        workspaceId: true,
        workspace: { select: { name: true } },
        probeStatus: true,
        probeCheckedAt: true,
        probeOkAt: true,
        healthState: {
          select: {
            failStreak: true,
            firstFailedAt: true,
            notifiedDown: true,
            notifiedDownAt: true,
          },
        },
      },
      orderBy: { name: 'asc' },
    });
    const schedules = await this.enabledSchedules(sources.map((s) => s.id));
    const monitored = new Set(schedules.map((s) => s.sourceId));
    const failing = await this.fetchFailingBySource(schedules);
    const now = new Date();
    return sources.map((s) => {
      const fetchFailingModels = failing.get(s.id) ?? 0;
      return {
        id: s.id,
        name: s.name,
        type: s.type,
        workspaceId: s.workspaceId as string,
        workspaceName: s.workspace?.name ?? '',
        health: classifyDataSourceHealth({
          monitored: monitored.has(s.id),
          probeStatus: freshProbeStatus(
            s.probeStatus,
            s.probeCheckedAt,
            now,
            env.DATA_SOURCE_PROBE_INTERVAL_MS,
          ),
          fetchFailingModels,
        }),
        checkedAt: s.probeCheckedAt,
        lastOkAt: s.probeOkAt,
        fetchFailingModels,
        state: {
          failStreak: s.healthState?.failStreak ?? 0,
          firstFailedAt: s.healthState?.firstFailedAt ?? null,
          notifiedDown: s.healthState?.notifiedDown ?? false,
          notifiedDownAt: s.healthState?.notifiedDownAt ?? null,
        },
      };
    });
  }

  /**
   * After a probe pass: tell the workspace's channels about sources that
   * went down and that came back. Each decision is `decideDataSourceNotice`;
   * this only gathers inputs and sends.
   */
  private async notifyTransitions(): Promise<void> {
    const verdicts = await this.loadVerdicts(SHARED_SOURCES);
    // Failures must span ~one probe interval, so a restart that probes twice
    // in a minute cannot count as "two in a row".
    const minSpanMs = env.DATA_SOURCE_PROBE_INTERVAL_MS * 0.5;
    for (const v of verdicts) {
      if (needsQuietReset(v.health, v.state)) {
        try {
          await this.prisma.dataSourceHealthState.updateMany({
            where: { sourceId: v.id },
            data: { failStreak: 0, firstFailedAt: null, notifiedDown: false },
          });
        } catch (err) {
          this.logger.warn(
            `Data source reset failed for ${v.id}: ${err instanceof Error ? err.message : String(err)}`,
          );
        }
        continue;
      }
      const notice = decideDataSourceNotice({
        health: v.health,
        state: v.state,
        checkedAt: v.checkedAt,
        minSpanMs,
      });
      if (!notice) continue;
      try {
        await this.sendNotice(v, notice);
      } catch (err) {
        this.logger.warn(
          `Data source notice ${notice} failed for ${v.id}: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }
  }

  /**
   * Flip the source's notified state by compare-and-swap, and write the
   * deliveries in the SAME transaction. A second backend instance that
   * reaches here loses the swap (count 0) and sends nothing; if the
   * deliveries fail, the flip rolls back and the next pass tries again.
   */
  private async sendNotice(
    v: Awaited<ReturnType<DataSourceHealthService['loadVerdicts']>>[number],
    notice: DataSourceNotice,
  ): Promise<void> {
    const down = notice === 'DOWN';
    const now = new Date();
    await this.prisma.$transaction(async (tx) => {
      await tx.dataSourceHealthState.upsert({
        where: { sourceId: v.id },
        create: { sourceId: v.id },
        update: {},
      });
      const swapped = await tx.dataSourceHealthState.updateMany({
        where: { sourceId: v.id, notifiedDown: !down },
        data: down
          ? { notifiedDown: true, notifiedDownAt: now }
          : { notifiedDown: false },
      });
      if (swapped.count !== 1) return;
      await this.outbox.enqueueDataSourceInTx(tx, {
        notice,
        sourceId: v.id,
        sourceName: v.name,
        workspaceId: v.workspaceId,
        workspaceName: v.workspaceName,
        health: !down
          ? 'CONNECTED'
          : v.health === 'FETCH_FAILED'
            ? 'FETCH_FAILED'
            : 'CONNECTION_FAILED',
        fetchFailingModels: v.fetchFailingModels,
        episodeAt: down ? now : (v.state.notifiedDownAt ?? now),
        at: now,
      });
    });
  }

  /** Schedules that are switched on — "a model is running" — optionally for
   *  these sources only. */
  private enabledSchedules(sourceIds?: string[]) {
    return this.prisma.inferenceSchedule.findMany({
      where: {
        enabled: true,
        ...(sourceIds ? { sourceId: { in: sourceIds } } : {}),
      },
      select: { modelId: true, sourceId: true },
    });
  }

  /** Per source: running schedules whose newest windows are a FETCH failure run. */
  private async fetchFailingBySource(
    schedules: { modelId: string; sourceId: string }[],
  ): Promise<Map<string, number>> {
    const out = new Map<string, number>();
    for (const sc of schedules) {
      const recent = await this.prisma.inferenceWindow.findMany({
        where: {
          modelId: sc.modelId,
          status: { in: ['SUCCEEDED', 'SKIPPED', 'FAILED'] },
        },
        orderBy: { windowStart: 'desc' },
        take: FETCH_FAILURE_STREAK,
        select: { status: true, failureReason: true, inputKey: true },
      });
      if (isFetchFailing(recent)) {
        out.set(sc.sourceId, (out.get(sc.sourceId) ?? 0) + 1);
      }
    }
    return out;
  }
}
