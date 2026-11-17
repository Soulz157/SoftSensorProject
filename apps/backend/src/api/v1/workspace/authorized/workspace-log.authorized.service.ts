import { Injectable } from '@nestjs/common';
import { PrismaService, type PrismaTypes } from '@softsensor/prisma';
import { AppException } from '@softsensor/common';
import { wallClockToUtc } from '@/lib/plant-time';
import {
  ACTION_CATEGORY,
  actionsForCategory,
  actorName,
  readDetails,
  workspaceLogSentence,
  type LogCategory,
  type LogDetails,
} from '@/lib/workspace-log';

export interface WorkspaceLogQuery {
  page: number;
  limit: number;
  userId?: string;
  category?: LogCategory;
  from?: string;
  to?: string;
}

/** Only the keys the page shows. A row never leaks anything else it may have
 *  been given (an older build's extra fields), and never an e-mail. */
function publicDetails(raw: unknown): LogDetails {
  const d = readDetails(raw);
  const out: LogDetails = {};
  if (d.subject) out.subject = d.subject;
  if (d.target) out.target = d.target;
  if (d.from != null) out.from = d.from;
  if (d.to != null) out.to = d.to;
  if (Array.isArray(d.changed)) out.changed = d.changed;
  if (typeof d.version === 'number') out.version = d.version;
  if (d.detail) out.detail = d.detail;
  return out;
}

/**
 * The workspace Activity log, read side: who did what, newest first. Visible
 * to the workspace's owner and its non-Viewer members, and to admins — a log
 * says who changed whose role, which a Viewer has no need to see. See
 * `lib/workspace-log.ts` for what is written and why.
 */
@Injectable()
export class WorkspaceLogAuthorizedService {
  constructor(private readonly prisma: PrismaService) {}

  private async assertCanRead(
    workspaceId: string,
    user: Auth.UserPayload,
  ): Promise<void> {
    if (user.role === 'ADMIN') return;
    const ws = await this.prisma.workspace.findFirst({
      where: {
        id: workspaceId,
        deletedAt: null,
        OR: [
          { ownerId: user.id },
          { members: { some: { userId: user.id, role: { not: 'VIEWER' } } } },
        ],
      },
      select: { id: true },
    });
    if (ws) return;
    // A Viewer is told no; anyone else is told nothing exists.
    const isViewer = await this.prisma.workspaceMember.findUnique({
      where: { workspaceId_userId: { workspaceId, userId: user.id } },
      select: { id: true },
    });
    throw new AppException({
      statusCode: isViewer ? 403 : 404,
      message: isViewer
        ? 'The activity log is visible to owners and staff'
        : 'Workspace not found',
      type: 'ERROR',
    });
  }

  private where(
    workspaceId: string,
    q: WorkspaceLogQuery,
  ): PrismaTypes.WorkspaceLogWhereInput {
    const createdAt: PrismaTypes.DateTimeFilter = {};
    const from = q.from ? wallClockToUtc(`${q.from}T00:00:00`) : null;
    // The end of the chosen plant day, inclusive.
    const to = q.to ? wallClockToUtc(`${q.to}T23:59:59.999`) : null;
    if (from) createdAt.gte = from;
    if (to) createdAt.lte = to;
    return {
      workspaceId,
      ...(q.userId && { userId: q.userId }),
      ...(q.category && { action: { in: actionsForCategory(q.category) } }),
      ...(Object.keys(createdAt).length > 0 && { createdAt }),
    };
  }

  async listService(
    workspaceId: string,
    user: Auth.UserPayload,
    q: WorkspaceLogQuery,
  ) {
    await this.assertCanRead(workspaceId, user);
    const where = this.where(workspaceId, q);
    const [rows, total, people] = await this.prisma.$transaction([
      this.prisma.workspaceLog.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (q.page - 1) * q.limit,
        take: q.limit,
        select: {
          id: true,
          action: true,
          details: true,
          createdAt: true,
          user: { select: { id: true, firstName: true, lastName: true } },
        },
      }),
      this.prisma.workspaceLog.count({ where }),
      // Everyone who has acted here: the "who" filter's choices.
      this.prisma.workspaceLog.findMany({
        where: { workspaceId },
        distinct: ['userId'],
        select: {
          user: { select: { id: true, firstName: true, lastName: true } },
        },
      }),
    ]);

    const items = rows.map((r) => ({
      id: r.id,
      action: r.action,
      category: ACTION_CATEGORY[r.action],
      sentence: workspaceLogSentence(r.action, actorName(r.user), r.details),
      actor: { id: r.user.id, name: actorName(r.user) },
      details: publicDetails(r.details),
      createdAt: r.createdAt.toISOString(),
    }));
    const actors = people
      .map((p) => ({ id: p.user.id, name: actorName(p.user) }))
      .sort((a, b) => a.name.localeCompare(b.name));

    return {
      statusCode: 200,
      message: 'Workspace log fetched successfully',
      type: 'SUCCESS' as const,
      data: { items, total, page: q.page, limit: q.limit, actors },
    };
  }
}
