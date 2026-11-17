import { Injectable } from '@nestjs/common';
import { PrismaService } from '@softsensor/prisma';
import { AppException } from '@softsensor/common';
import { parseIntervalMinutes } from '@/lib/inference-windows';
import { readLiveSourceOverride } from '@/lib/live-source-override';
import {
  allTagList,
  buildImpact,
  datasetTags,
  type ImpactResult,
  scheduleTags,
  type VisibleWorkspaces,
} from '@/lib/data-source-impact';
import { classifyPiTag, type PiTagStatus } from '@/lib/pi-tag-quality';
import { dataSourceAccessWhere } from '@/lib/data-source-access';
import { DataSourceConnectService } from './data-source.connect.service';

/** A check on one source at most this often: PI is not a polling target. */
const CHECK_MIN_GAP_MS = 30_000;
/** Beyond this many tags a source is read in the first N only. */
const MAX_CHECK_TAGS = 300;
/** A reading older than this many schedule intervals is stale... */
const STALE_INTERVALS = 3;
/**
 * ...but never sooner than this. PI's snapshot time only moves when a value
 * passes exception reporting, so a steady, healthy tag can sit for many
 * minutes; a threshold of 3 × a 1-minute interval would flag it at once, and
 * an operator who sees Stale on healthy tags stops believing it. A sensor
 * that is genuinely stuck is still caught within the hour.
 */
const MIN_STALE_MINUTES = 60;

interface TagCurrentRow {
  tag_name: string;
  value?: number | string | null;
  timestamp?: string | null;
  isGood?: boolean | null;
  questionable?: boolean | null;
  substituted?: boolean | null;
}

export interface TagCheck {
  tag: string;
  status: PiTagStatus;
  reason?: string;
  value: number | string | null;
  timestamp: string | null;
  /** Good by PI's flag but not updated for several intervals: a stuck sensor. */
  stale: boolean;
}

/**
 * A data source's tags and the models that depend on them — "if this tag
 * fails, who is hit?" — plus an on-demand live check of those tags.
 *
 * Who may ask: the source's creator or a member of a workspace it is shared
 * with (`dataSourceAccessWhere`), an admin, or a member of a workspace whose
 * RUNNING model reads it (so a purple row on the Overview always opens). A
 * model in a workspace the asker is not in is counted, never named.
 */
@Injectable()
export class DataSourceImpactService {
  private readonly lastCheck = new Map<string, number>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly connect: DataSourceConnectService,
  ) {}

  private async visibleWorkspaces(
    user: Auth.UserPayload,
  ): Promise<VisibleWorkspaces> {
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
   * The source, or a 404 that never confirms one the asker cannot see.
   * `full` is whether they could already query it themselves (admin, creator,
   * or a member of a workspace it is shared with). Someone let in only
   * because a running model of theirs reads it is NOT `full`: they must not
   * learn tags — or read live values — that only other workspaces' models use.
   */
  private async authorize(
    user: Auth.UserPayload,
    id: string,
    visible: VisibleWorkspaces,
  ) {
    const select = { id: true, name: true, type: true } as const;
    const source =
      user.role === 'ADMIN'
        ? await this.prisma.dataSource.findUnique({ where: { id }, select })
        : await this.prisma.dataSource.findFirst({
            where: { id, ...dataSourceAccessWhere(user.id) },
            select,
          });
    if (source) return { source, full: true };

    // Not theirs, but a running model of one of THEIR workspaces reads it.
    if (visible !== 'ALL' && visible.size > 0) {
      const reads = await this.prisma.inferenceSchedule.findFirst({
        where: {
          sourceId: id,
          enabled: true,
          model: { workspaceId: { in: [...visible] } },
        },
        select: { id: true },
      });
      if (reads) {
        const found = await this.prisma.dataSource.findUnique({
          where: { id },
          select,
        });
        if (found) return { source: found, full: false };
      }
    }
    throw new AppException({
      statusCode: 404,
      message: 'Data source not found',
      type: 'ERROR',
    });
  }

  private async load(id: string, visible: VisibleWorkspaces) {
    const schedules = await this.prisma.inferenceSchedule.findMany({
      where: {
        sourceId: id,
        enabled: true,
        model: { workspace: { deletedAt: null } },
      },
      select: {
        fetchConfig: true,
        model: {
          select: {
            id: true,
            name: true,
            workspaceId: true,
            workspace: { select: { name: true } },
          },
        },
      },
    });
    const runningIds = schedules.map((s) => s.model.id);
    const [trained, states] = await Promise.all([
      this.prisma.model.findMany({
        where: {
          id: { notIn: runningIds },
          workspace: { deletedAt: null },
          dataset: { sourceIds: { has: id } },
        },
        select: {
          id: true,
          name: true,
          workspaceId: true,
          workspace: { select: { name: true } },
          dataset: { select: { pipelineConfig: true, tags: true } },
        },
      }),
      this.prisma.modelAlertState.findMany({
        where: { modelId: { in: runningIds }, axis: 'MONITORING' },
        select: { modelId: true, frozenColumns: true },
      }),
    ]);

    const columnTagMapOf = new Map(
      schedules.map(
        (s) =>
          [
            s.model.id,
            readLiveSourceOverride(s.fetchConfig)?.columnTagMap ?? {},
          ] as const,
      ),
    );
    const impact = buildImpact({
      running: schedules.map((s) => ({
        id: s.model.id,
        name: s.model.name,
        workspaceId: s.model.workspaceId,
        workspaceName: s.model.workspace.name,
        tags: scheduleTags(s.fetchConfig),
      })),
      trainedOn: trained.map((m) => ({
        id: m.id,
        name: m.name,
        workspaceId: m.workspaceId,
        workspaceName: m.workspace.name,
        tags: datasetTags(m.dataset?.pipelineConfig, m.dataset?.tags ?? []),
      })),
      frozen: new Map(
        states.map((st) => {
          // Monitoring names TRAINING columns; under a live source override
          // the schedule fetches (and the table lists) the mapped PI tags.
          const map = columnTagMapOf.get(st.modelId) ?? {};
          return [st.modelId, st.frozenColumns.map((c) => map[c] ?? c)];
        }),
      ),
      visible,
    });
    return { impact, schedules };
  }

  /** A viewer who is not `full` sees only the tags a model of THEIRS uses. */
  private scoped(impact: ImpactResult, full: boolean): ImpactResult {
    if (full) return impact;
    const tags = impact.tags.filter(
      (t) => t.running.length + t.trainedOn.length > 0,
    );
    return { ...impact, tags, totals: { ...impact.totals, tags: tags.length } };
  }

  async getImpactService(user: Auth.UserPayload, id: string) {
    const visible = await this.visibleWorkspaces(user);
    const { source, full } = await this.authorize(user, id, visible);
    const loaded = await this.load(id, visible);
    const impact = this.scoped(loaded.impact, full);
    return {
      statusCode: 200,
      message: 'Data source impact fetched successfully',
      type: 'SUCCESS' as const,
      data: { source, ...impact },
    };
  }

  /**
   * Read PI's snapshot for the source's tags NOW. The tag list is the
   * server's own (never the client's), so this cannot be pointed at tags the
   * asker has no business with. PI only; at most once per source per 30 s.
   */
  async checkService(user: Auth.UserPayload, id: string, now = Date.now()) {
    const visible = await this.visibleWorkspaces(user);
    const { source, full } = await this.authorize(user, id, visible);
    if (source.type !== 'aveva') {
      throw new AppException({
        statusCode: 400,
        message: 'Live check is only available for PI sources.',
        type: 'ERROR',
      });
    }
    const last = this.lastCheck.get(id);
    if (last !== undefined && now - last < CHECK_MIN_GAP_MS) {
      throw new AppException({
        statusCode: 429,
        message: 'This source was just checked. Try again in a moment.',
        type: 'ERROR',
      });
    }
    this.lastCheck.set(id, now);

    const loaded = await this.load(id, visible);
    const { schedules } = loaded;
    const impact = this.scoped(loaded.impact, full);
    const tags = allTagList(impact).slice(0, MAX_CHECK_TAGS);
    const intervals = schedules
      .map((s) => {
        const raw = (s.fetchConfig as { intervalTime?: unknown } | null)
          ?.intervalTime;
        return typeof raw === 'string' ? parseIntervalMinutes(raw) : null;
      })
      .filter((m): m is number => m !== null);
    const staleAfterMinutes = Math.max(
      MIN_STALE_MINUTES,
      intervals.length > 0 ? Math.min(...intervals) * STALE_INTERVALS : 0,
    );

    if (tags.length === 0) {
      return this.checkResponse([], staleAfterMinutes, now, false);
    }
    let res: { data?: { tags?: TagCurrentRow[] } };
    try {
      res = (await this.connect.tagsCurrentTrusted(id, {
        tagList: tags,
      })) as { data?: { tags?: TagCurrentRow[] } };
    } catch (err) {
      // A check that never read PI must not lock the next attempt out.
      this.lastCheck.delete(id);
      throw err;
    }
    const byTag = new Map(
      (res.data?.tags ?? []).map((r) => [r.tag_name, r] as const),
    );
    const checks: TagCheck[] = tags.map((tag) => {
      const row = byTag.get(tag);
      const timestamp = row?.timestamp ?? null;
      const at = timestamp ? Date.parse(timestamp) : NaN;
      return {
        tag,
        ...classifyPiTag(row),
        value: row?.value ?? null,
        timestamp,
        stale: Number.isFinite(at) && now - at > staleAfterMinutes * 60_000,
      };
    });
    return this.checkResponse(
      checks,
      staleAfterMinutes,
      now,
      impact.tags.length > MAX_CHECK_TAGS,
    );
  }

  private checkResponse(
    checks: TagCheck[],
    staleAfterMinutes: number,
    now: number,
    truncated: boolean,
  ) {
    return {
      statusCode: 200,
      message: 'Tags checked',
      type: 'SUCCESS' as const,
      data: {
        checkedAt: new Date(now).toISOString(),
        staleAfterMinutes,
        truncated,
        tags: checks,
      },
    };
  }
}
