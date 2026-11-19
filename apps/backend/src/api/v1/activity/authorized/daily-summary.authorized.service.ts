import { Injectable } from '@nestjs/common';
import { PrismaService } from '@softsensor/prisma';
import { AppException } from '@softsensor/common';
import { plantDate } from '@/lib/plant-time';
import type { DailySummaryData } from '@/lib/notification-daily-summary';
import {
  aggregateSnapshots,
  elapsedDays,
  filterSortPage,
  isLocalDate,
  periodRange,
  sumSummaries,
  type PeriodRange,
  type PeriodSummary,
  type SummaryPeriod,
} from '@/lib/summary-period';
import type { SummaryQuery } from './dto/summary-query.dto';

/** Days a snapshot lives (the retention window), and so the most the day
 *  stepper can walk. */
const MAX_DATES = 400;
/** Rows per page on a workspace's Summary. */
const ROWS_PER_PAGE = 25;
/** On the global page: workspaces per page, rows shown per workspace. */
const WORKSPACES_PER_PAGE = 10;
const ROWS_PER_WORKSPACE = 10;

/** What the service accepts: the validated DTO, or any part of it (tests and
 *  older callers pass only a date). */
export type SummaryQueryInput = Partial<SummaryQuery>;

function badRequest(message: string): AppException {
  return new AppException({ statusCode: 400, message, type: 'ERROR' });
}

/**
 * The Summary tab, read side: the daily snapshots the 08:00 sweep froze,
 * shown as a calendar Day, Week, Month or Year and filtered (lib/
 * summary-period.ts does the maths). Members, the owner and admins may read a
 * workspace's — the same "belongs to the workspace" rule the Alerts page
 * applies. A `day` answer also carries the snapshot itself (`date`,
 * `summary`), as before.
 */
@Injectable()
export class DailySummaryAuthorizedService {
  constructor(private readonly prisma: PrismaService) {}

  private async assertCanRead(
    user: Auth.UserPayload,
    workspaceId: string,
  ): Promise<void> {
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
      select: { id: true },
    });
    // 404, not 403: never confirm a workspace the reader cannot see exists.
    if (!ws) {
      throw new AppException({
        statusCode: 404,
        message: 'Workspace not found',
        type: 'ERROR',
      });
    }
  }

  /** Workspaces whose summaries the reader may see: their own (owner or
   *  member), or every live one for an admin. */
  private async visibleWorkspaces(
    user: Auth.UserPayload,
  ): Promise<{ id: string; name: string }[]> {
    return this.prisma.workspace.findMany({
      where: {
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
      select: { id: true, name: true },
      orderBy: { name: 'asc' },
    });
  }

  /** Period and anchor from the query; a bad date is a 400 before any read. */
  private parse(query: SummaryQueryInput): {
    period: SummaryPeriod;
    anchor: string | undefined;
  } {
    const anchor = query.anchor ?? query.date;
    if (anchor !== undefined && !isLocalDate(anchor)) {
      throw badRequest('Invalid date');
    }
    return { period: query.period ?? 'day', anchor };
  }

  /** No anchor: a day opens on the latest day with data, anything longer on
   *  the period around today. */
  private resolveRange(
    period: SummaryPeriod,
    anchor: string | undefined,
    dates: string[],
    today: string,
  ): PeriodRange {
    const at = anchor ?? (period === 'day' ? (dates[0] ?? today) : today);
    return periodRange(period, at);
  }

  private chartOf(range: PeriodRange, chart: number[]) {
    return range.buckets.map((b, i) => ({
      label: b.label,
      from: b.from,
      to: b.to,
      value: chart[i] ?? 0,
    }));
  }

  async getService(
    user: Auth.UserPayload,
    workspaceId: string,
    query: SummaryQueryInput = {},
  ) {
    const { period, anchor } = this.parse(query);
    await this.assertCanRead(user, workspaceId);
    const today = plantDate(new Date()).date;

    const dateRows = await this.prisma.dailySummarySnapshot.findMany({
      where: { workspaceId },
      orderBy: { localDate: 'desc' },
      take: MAX_DATES,
      select: { localDate: true },
    });
    const dates = dateRows.map((r) => r.localDate);
    const range = this.resolveRange(period, anchor, dates, today);

    const snaps = await this.prisma.dailySummarySnapshot.findMany({
      where: { workspaceId, localDate: { gte: range.from, lte: range.to } },
      orderBy: { localDate: 'asc' },
      select: { localDate: true, data: true },
    });
    const typed = snaps.map((s) => ({
      localDate: s.localDate,
      data: s.data as unknown as DailySummaryData,
    }));
    const agg = aggregateSnapshots(typed, range, today);
    const page = filterSortPage(agg.rows, {
      status: query.status,
      q: query.q,
      modelIds: query.modelIds,
      sort: query.sort,
      page: query.page,
      limit: ROWS_PER_PAGE,
    });
    const daySnap = period === 'day' ? typed[0] : undefined;

    return {
      statusCode: 200,
      message: 'Summary fetched',
      type: 'SUCCESS' as const,
      data: {
        period,
        range,
        dates,
        coverage: agg.coverage,
        kpi: agg.kpi,
        chart: this.chartOf(range, agg.chart),
        rows: page.rows,
        totalRows: page.total,
        page: query.page ?? 1,
        limit: ROWS_PER_PAGE,
        // Every model seen in the period: the model filter's choices.
        models: agg.rows
          .map((r) => ({ id: r.modelId, name: r.model }))
          .sort((a, b) => a.name.localeCompare(b.name)),
        legend: agg.legend,
        // The day view, as before.
        date: period === 'day' ? range.from : null,
        summary: daySnap?.data ?? null,
      },
    };
  }

  /**
   * The global Alerts page: one period across every workspace the reader can
   * see (or the ones they picked). Summed cards and chart; then the
   * workspaces that alerted, still-open first, a page of them at a time, each
   * with its first rows; and the quiet ones as one "all clear" list.
   */
  async listService(user: Auth.UserPayload, query: SummaryQueryInput = {}) {
    const { period, anchor } = this.parse(query);
    const today = plantDate(new Date()).date;
    const visible = await this.visibleWorkspaces(user);
    const picked = query.workspaceIds?.length
      ? new Set(query.workspaceIds)
      : null;
    const inScope = picked ? visible.filter((w) => picked.has(w.id)) : visible;
    const ids = inScope.map((w) => w.id);
    const names = new Map(visible.map((w) => [w.id, w.name]));

    const dateRows = ids.length
      ? await this.prisma.dailySummarySnapshot.findMany({
          where: { workspaceId: { in: ids } },
          distinct: ['localDate'],
          orderBy: { localDate: 'desc' },
          take: MAX_DATES,
          select: { localDate: true },
        })
      : [];
    const dates = dateRows.map((r) => r.localDate);
    const range = this.resolveRange(period, anchor, dates, today);

    const snaps = ids.length
      ? await this.prisma.dailySummarySnapshot.findMany({
          where: {
            workspaceId: { in: ids },
            localDate: { gte: range.from, lte: range.to },
          },
          orderBy: { localDate: 'asc' },
          select: { workspaceId: true, localDate: true, data: true },
        })
      : [];
    const byWs = new Map<
      string,
      { localDate: string; data: DailySummaryData }[]
    >();
    for (const s of snaps) {
      const list = byWs.get(s.workspaceId) ?? [];
      list.push({
        localDate: s.localDate,
        data: s.data as unknown as DailySummaryData,
      });
      byWs.set(s.workspaceId, list);
    }

    const all: Array<{
      workspaceId: string;
      workspaceName: string;
      agg: PeriodSummary;
    }> = [...byWs].map(([workspaceId, list]) => ({
      workspaceId,
      workspaceName: names.get(workspaceId) ?? '',
      agg: aggregateSnapshots(list, range, today),
    }));

    const withRows = all
      .map((w) => {
        const shown = filterSortPage(w.agg.rows, {
          status: query.status,
          q: query.q,
          sort: query.sort,
          page: 1,
          limit: ROWS_PER_WORKSPACE,
        });
        return {
          workspaceId: w.workspaceId,
          workspaceName: w.workspaceName,
          kpi: w.agg.kpi,
          rows: shown.rows,
          totalRows: shown.total,
          moreRows: Math.max(0, shown.total - shown.rows.length),
        };
      })
      .filter((w) => w.totalRows > 0)
      .sort(
        (a, b) =>
          b.kpi.stillOpen - a.kpi.stillOpen ||
          b.kpi.alerted - a.kpi.alerted ||
          a.workspaceName.localeCompare(b.workspaceName),
      );
    const page = query.page ?? 1;
    const quiet = all
      .filter((w) => w.agg.rows.length === 0)
      .map((w) => ({
        workspaceId: w.workspaceId,
        workspaceName: w.workspaceName,
      }))
      .sort((a, b) => a.workspaceName.localeCompare(b.workspaceName));
    const summed = sumSummaries(
      all.map((w) => w.agg),
      range.buckets.length,
    );

    // The day view, as before: that day's snapshot per workspace.
    const summaries =
      period === 'day'
        ? all
            .map((w) => ({
              workspaceId: w.workspaceId,
              workspaceName: w.workspaceName,
              summary: byWs.get(w.workspaceId)?.[0]?.data as DailySummaryData,
            }))
            .filter((s) => s.summary)
            .sort(
              (a, b) =>
                b.summary.kpi.stillOpen - a.summary.kpi.stillOpen ||
                b.summary.kpi.alerted - a.summary.kpi.alerted ||
                a.workspaceName.localeCompare(b.workspaceName),
            )
        : [];

    return {
      statusCode: 200,
      message: 'Summaries fetched',
      type: 'SUCCESS' as const,
      data: {
        period,
        range,
        dates,
        coverage: {
          daysWithData: new Set(snaps.map((s) => s.localDate)).size,
          days: elapsedDays(range, today),
        },
        kpi: summed.kpi,
        chart: this.chartOf(range, summed.chart),
        workspaces: withRows.slice(
          (page - 1) * WORKSPACES_PER_PAGE,
          page * WORKSPACES_PER_PAGE,
        ),
        totalWorkspaces: withRows.length,
        page,
        limit: WORKSPACES_PER_PAGE,
        quiet,
        // Every workspace the reader can see: the workspace filter's choices.
        workspaceOptions: visible,
        date: period === 'day' ? range.from : null,
        summaries,
      },
    };
  }
}
