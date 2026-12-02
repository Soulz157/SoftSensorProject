import {
  Injectable,
  Logger,
  OnApplicationShutdown,
  OnModuleInit,
} from '@nestjs/common';
import { PrismaService, type PrismaTypes } from '@softsensor/prisma';
import { env } from '@/config/env.config';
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

/** Sources shared to a live workspace: listed even while nothing runs on them. */
const SHARED_SOURCE: PrismaTypes.DataSourceWhereInput = {
  workspaceId: { not: null },
  workspace: { deletedAt: null },
};

export interface DataSourceHealthRow {
  id: string;
  name: string;
  type: string;
  /** The workspace this row is shown under (a source can appear in more
   *  than one — see `loadVerdicts`). */
  workspaceId: string;
  health: DataSourceHealth;
  /** Last connection check, ISO; null = never checked. */
  checkedAt: string | null;
  /** Last check that connected, ISO; null = never connected. */
  lastOkAt: string | null;
  /** Deployed models reading from this source whose fetch is failing. */
  fetchFailingModels: number;
}

interface WorkspaceRef {
  id: string;
  name: string;
}

/**
 * Keeps the data sources running models read from checked, and answers "is
 * this workspace's data flowing?" for the Overview map.
 *
 * WHICH WORKSPACES A SOURCE BELONGS TO: the one it is shared to (if any),
 * plus the workspace of every model whose enabled schedule reads from it. A
 * creator-private source a model runs on therefore shows — by name — in that
 * model's workspace (the team depends on it), and a source shared to A but
 * read by a model in B shows in both.
 *
 * The probe is the connector's own Test Connection (no new python route), on
 * the same `setInterval(...).unref()` shape the other background ticks use —
 * no queue. Sources are probed one at a time so a plant's PI server never
 * sees a burst.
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
      // Only sources a running model reads from, shared or private. An idle
      // source is neither probed nor alerted on (it reads "Not monitored");
      // the preflight at deploy time checks it before a model starts on it.
      const watched = new Set(
        (await this.enabledSchedules()).map((s) => s.sourceId),
      );
      const rows = watched.size
        ? await this.prisma.dataSource.findMany({
            where: {
              id: { in: [...watched] },
              type: { in: [...PROBED_SOURCE_TYPES] },
            },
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
          : 'Data source probe: no monitored sources (no enabled inference schedule reads from a data source).',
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
   * One row per (source, workspace) for every workspace the user can see:
   * owner or member, any non-deleted workspace for an ADMIN (the same rule
   * the notification feed uses). Never host, username, config or the secret
   * — a name and a verdict.
   */
  async listHealthService(user: Auth.UserPayload) {
    const [verdicts, visible] = await Promise.all([
      this.loadVerdicts(),
      this.visibleWorkspaceIds(user),
    ]);
    const data: DataSourceHealthRow[] = [];
    for (const v of verdicts) {
      for (const ws of v.workspaces) {
        if (visible !== 'ALL' && !visible.has(ws.id)) continue;
        data.push({
          id: v.id,
          name: v.name,
          type: v.type,
          workspaceId: ws.id,
          health: v.health,
          checkedAt: v.checkedAt?.toISOString() ?? null,
          lastOkAt: v.lastOkAt?.toISOString() ?? null,
          fetchFailingModels: v.fetchFailingModels,
        });
      }
    }
    return {
      statusCode: 200,
      message: 'Data source health fetched successfully',
      type: 'SUCCESS' as const,
      data,
    };
  }

  private async visibleWorkspaceIds(
    user: Auth.UserPayload,
  ): Promise<Set<string> | 'ALL'> {
    if (user.role === 'ADMIN') return 'ALL';
    const rows = await this.prisma.workspace.findMany({
      where: {
        deletedAt: null,
        OR: [{ ownerId: user.id }, { members: { some: { userId: user.id } } }],
      },
      select: { id: true },
    });
    return new Set(rows.map((r) => r.id));
  }

  /**
   * THE one verdict per source, for the page the user reads and for the
   * message a channel gets — so they can never disagree. Covers every
   * probed-type source that is shared to a live workspace or read by a
   * running model; a private source nothing runs on belongs to no
   * workspace and is left out.
   */
  private async loadVerdicts() {
    const schedules = await this.enabledSchedules();
    const running = [...new Set(schedules.map((s) => s.sourceId))];
    const sources = await this.prisma.dataSource.findMany({
      where: {
        type: { in: [...PROBED_SOURCE_TYPES] },
        OR: [SHARED_SOURCE, { id: { in: running } }],
      },
      select: {
        id: true,
        name: true,
        type: true,
        workspaceId: true,
        workspace: { select: { name: true, deletedAt: true } },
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
    const failing = await this.fetchFailingBySource(schedules);
    const now = new Date();

    return sources.map((s) => {
      const workspaces = new Map<string, string>();
      if (s.workspaceId && s.workspace && !s.workspace.deletedAt) {
        workspaces.set(s.workspaceId, s.workspace.name);
      }
      for (const sc of schedules) {
        if (sc.sourceId === s.id && sc.workspace) {
          workspaces.set(sc.workspace.id, sc.workspace.name);
        }
      }
      const monitored = schedules.some((sc) => sc.sourceId === s.id);
      const fetchFailingModels = failing.get(s.id) ?? 0;
      return {
        id: s.id,
        name: s.name,
        type: s.type,
        workspaces: [...workspaces].map(
          ([id, name]): WorkspaceRef => ({ id, name }),
        ),
        health: classifyDataSourceHealth({
          monitored,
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
   * After a probe pass: tell the workspaces' channels about sources that
   * went down and that came back. Each decision is `decideDataSourceNotice`;
   * this only gathers inputs and sends.
   */
  private async notifyTransitions(): Promise<void> {
    const verdicts = await this.loadVerdicts();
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
   * deliveries — to every workspace the source belongs to — in the SAME
   * transaction. A second backend instance that reaches here loses the swap
   * (count 0) and sends nothing; if the deliveries fail, the flip rolls back
   * and the next pass tries again.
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
        workspaces: v.workspaces,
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

  /** Schedules that are switched on — "a model is running" — with the
   *  model's workspace (null when that workspace is deleted). */
  private async enabledSchedules(): Promise<
    { modelId: string; sourceId: string; workspace: WorkspaceRef | null }[]
  > {
    const rows = await this.prisma.inferenceSchedule.findMany({
      where: { enabled: true },
      select: {
        modelId: true,
        sourceId: true,
        model: {
          select: {
            workspace: { select: { id: true, name: true, deletedAt: true } },
          },
        },
      },
    });
    return rows.map((r) => {
      const ws = r.model?.workspace;
      return {
        modelId: r.modelId,
        sourceId: r.sourceId,
        workspace: ws && !ws.deletedAt ? { id: ws.id, name: ws.name } : null,
      };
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
