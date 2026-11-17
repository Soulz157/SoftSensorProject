import { Injectable } from '@nestjs/common';
import { PrismaService } from '@softsensor/prisma';
import { AppException } from '@softsensor/common';
import type { DailySummaryData } from '@/lib/notification-daily-summary';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
/** Matches the retention window: older snapshots are gone anyway. */
const MAX_DATES = 90;

/**
 * The in-app Daily Summary, read side: the snapshots the 08:00 sweep froze
 * for one workspace. Members, the owner and admins may read them — the same
 * "belongs to the workspace" rule the Alerts page applies.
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

  /**
   * `dates`: every day that has a summary, newest first (what the stepper
   * walks). `summary`: the requested day's snapshot, or the latest when no
   * date is asked for; null when that day has none.
   */
  async getService(
    user: Auth.UserPayload,
    workspaceId: string,
    date: string | undefined,
  ) {
    if (date !== undefined && !DATE_RE.test(date)) {
      throw new AppException({
        statusCode: 400,
        message: 'Invalid date',
        type: 'ERROR',
      });
    }
    await this.assertCanRead(user, workspaceId);

    const rows = await this.prisma.dailySummarySnapshot.findMany({
      where: { workspaceId },
      orderBy: { localDate: 'desc' },
      take: MAX_DATES,
      select: { localDate: true },
    });
    const dates = rows.map((r) => r.localDate);
    const wanted = date ?? dates[0];
    const snap = wanted
      ? await this.prisma.dailySummarySnapshot.findUnique({
          where: { workspaceId_localDate: { workspaceId, localDate: wanted } },
          select: { localDate: true, data: true },
        })
      : null;
    return {
      statusCode: 200,
      message: 'Daily summary fetched',
      type: 'SUCCESS' as const,
      data: {
        dates,
        date: snap?.localDate ?? wanted ?? null,
        summary: snap ? (snap.data as unknown as DailySummaryData) : null,
      },
    };
  }

  /** Workspaces whose summaries the reader may see: their own (owner or
   *  member), or every live one for an admin — the rule the global Alerts
   *  page already applies to its live list. */
  private async visibleWorkspaceIds(user: Auth.UserPayload): Promise<string[]> {
    const rows = await this.prisma.workspace.findMany({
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
      select: { id: true },
    });
    return rows.map((r) => r.id);
  }

  /**
   * The global Alerts page's Daily summary: one day across every workspace
   * the reader can see. `dates` is every day ANY of them has a summary,
   * newest first; `summaries` is that day's, one per workspace that has one
   * (a workspace with no running model that morning has none).
   */
  async listService(user: Auth.UserPayload, date: string | undefined) {
    if (date !== undefined && !DATE_RE.test(date)) {
      throw new AppException({
        statusCode: 400,
        message: 'Invalid date',
        type: 'ERROR',
      });
    }
    const ids = await this.visibleWorkspaceIds(user);
    if (ids.length === 0) {
      return this.listResponse([], null, []);
    }
    const rows = await this.prisma.dailySummarySnapshot.findMany({
      where: { workspaceId: { in: ids } },
      distinct: ['localDate'],
      orderBy: { localDate: 'desc' },
      take: MAX_DATES,
      select: { localDate: true },
    });
    const dates = rows.map((r) => r.localDate);
    const wanted = date ?? dates[0] ?? null;
    const snaps = wanted
      ? await this.prisma.dailySummarySnapshot.findMany({
          where: { workspaceId: { in: ids }, localDate: wanted },
          select: {
            workspaceId: true,
            data: true,
            workspace: { select: { name: true } },
          },
        })
      : [];
    const summaries = snaps
      .map((s) => ({
        workspaceId: s.workspaceId,
        workspaceName: s.workspace.name,
        summary: s.data as unknown as DailySummaryData,
      }))
      // Most still-open problems first, then most alerted, then by name.
      .sort(
        (a, b) =>
          b.summary.kpi.stillOpen - a.summary.kpi.stillOpen ||
          b.summary.kpi.alerted - a.summary.kpi.alerted ||
          a.workspaceName.localeCompare(b.workspaceName),
      );
    return this.listResponse(dates, wanted, summaries);
  }

  private listResponse(
    dates: string[],
    date: string | null,
    summaries: {
      workspaceId: string;
      workspaceName: string;
      summary: DailySummaryData;
    }[],
  ) {
    return {
      statusCode: 200,
      message: 'Daily summaries fetched',
      type: 'SUCCESS' as const,
      data: { dates, date, summaries },
    };
  }
}
