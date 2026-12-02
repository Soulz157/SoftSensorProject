import { Injectable } from '@nestjs/common';
import { PrismaEnums, PrismaService, PrismaTypes } from '@softsensor/prisma';
import type {
  ActivityLogQueryDto,
  AdminUserQueryDto,
  PaginationQueryDto,
  UpdateUserRoleDto,
} from './dto/auth.admin.dto';
import { AppException } from '@softsensor/common';
import {
  EXPIRY_THRESHOLDS_DAYS,
  FREE_PLAN_NAME,
  daysLeftOf,
} from '@/api/v1/user-notification/core/subscription-expiry.logic';

/** A user's place in one workspace, for the admin Activity Log. */
export interface UserWorkspace {
  id: string;
  name: string;
  icon: string;
  color: string;
  /** Null: worked there without being a member (an ADMIN, a removed member). */
  role: PrismaEnums.WorkspaceRole | null;
  actions7d: number;
  lastActionAt: string | null;
}

/** Workspaces the summary ranks: the busiest, not the whole platform. */
const SUMMARY_WORKSPACE_LIMIT = 8;

/** Subscription states the admin pages show (CANCELED is a user's own choice,
 *  not a period that ran out). */
const PLAN_STATUSES = ['ACTIVE', 'TRIALING', 'EXPIRED'] as const;

/** "Ending soon" = within the widest expiry-notice band (30 days). */
const ENDING_SOON_DAYS = Math.max(...EXPIRY_THRESHOLDS_DAYS);

/**
 * The plan to show for a user: the newest live one (a renewed user shows the
 * new plan, not the old one), else the newest that ended, else none. Input is
 * newest-first, as queried.
 */
function pickCurrentPlan<T extends { status: string }>(subs: T[]): T[] {
  const chosen =
    subs.find((s) => s.status === 'ACTIVE' || s.status === 'TRIALING') ??
    subs[0];
  return chosen ? [chosen] : [];
}

type AuthLogActionFilter = 'LOGIN' | 'LOGOUT';

@Injectable()
export class AuthAdminService {
  constructor(private readonly prisma: PrismaService) {}

  async listActivityLog(args: ActivityLogQueryDto) {
    const { page, limit, action, userId } = args;

    const where: {
      action?: AuthLogActionFilter;
      userId?: string;
    } = {
      ...(action ? { action } : {}),
      ...(userId ? { userId } : {}),
    };

    const [items, total] = await this.prisma.$transaction([
      this.prisma.authLog.findMany({
        where,
        include: {
          user: {
            select: {
              id: true,
              firstName: true,
              lastName: true,
              email: true,
            },
          },
        },
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.prisma.authLog.count({ where }),
    ]);

    return {
      statusCode: 200,
      message: 'Activity log fetched',
      type: 'SUCCESS',
      data: { items, total, page, limit },
    };
  }

  async listUserStats(args: PaginationQueryDto) {
    const { page, limit } = args;

    // Soft-deleted accounts (scrambled e-mail, `deletedAt` set) are not
    // users any more: they must not be listed or counted.
    const where = { deletedAt: null };
    const [users, total] = await this.prisma.$transaction([
      this.prisma.user.findMany({
        where,
        select: {
          id: true,
          firstName: true,
          lastName: true,
          email: true,
          role: true,
          createdAt: true,
        },
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.prisma.user.count({ where }),
    ]);

    const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);

    const countMap = new Map<string, number>();

    if (users.length > 0) {
      const groups = await this.prisma.authLog.groupBy({
        by: ['userId'],
        where: {
          action: 'LOGIN',
          createdAt: { gte: sevenDaysAgo },
          userId: { in: users.map((u) => u.id) },
        },
        _count: { id: true },
      });

      for (const g of groups) {
        countMap.set(g.userId, g._count.id);
      }
    }

    const workspacesByUser = await this.workspacesOf(
      users.map((u) => u.id),
      sevenDaysAgo,
    );

    const items = users.map((u) => ({
      ...u,
      logins7d: countMap.get(u.id) ?? 0,
      workspaces: workspacesByUser.get(u.id) ?? [],
    }));

    return {
      statusCode: 200,
      message: 'User stats fetched',
      type: 'SUCCESS',
      data: { items, total, page, limit },
    };
  }

  /**
   * Per user (one page of them): every live workspace they belong to, with
   * their role, and how much they did in each since `since`. Work comes from
   * WorkspaceLog, the workspace's own "who did what" record. A workspace the
   * user worked in without being a member (an ADMIN, a removed member) is kept
   * with `role: null` rather than dropped. Active workspaces sort first.
   */
  private async workspacesOf(
    userIds: string[],
    since: Date,
  ): Promise<Map<string, UserWorkspace[]>> {
    const out = new Map<string, UserWorkspace[]>();
    if (userIds.length === 0) return out;

    const [members, activity] = await Promise.all([
      this.prisma.workspaceMember.findMany({
        where: { userId: { in: userIds }, workspace: { deletedAt: null } },
        select: {
          userId: true,
          role: true,
          workspace: {
            select: { id: true, name: true, icon: true, color: true },
          },
        },
      }),
      this.prisma.workspaceLog.groupBy({
        by: ['userId', 'workspaceId'],
        where: {
          userId: { in: userIds },
          createdAt: { gte: since },
          workspace: { deletedAt: null },
        },
        _count: { id: true },
        _max: { createdAt: true },
      }),
    ]);

    const workKey = (userId: string, workspaceId: string) =>
      `${userId}\u0000${workspaceId}`;
    const work = new Map(
      activity.map((a) => [workKey(a.userId, a.workspaceId), a]),
    );

    // Work in a workspace with no membership row needs the workspace's name.
    const memberKeys = new Set(
      members.map((m) => workKey(m.userId, m.workspace.id)),
    );
    const orphanIds = [
      ...new Set(
        activity
          .filter((a) => !memberKeys.has(workKey(a.userId, a.workspaceId)))
          .map((a) => a.workspaceId),
      ),
    ];
    const orphanWorkspaces =
      orphanIds.length > 0
        ? await this.prisma.workspace.findMany({
            where: { id: { in: orphanIds }, deletedAt: null },
            select: { id: true, name: true, icon: true, color: true },
          })
        : [];
    const orphanById = new Map(orphanWorkspaces.map((w) => [w.id, w]));

    const push = (userId: string, item: UserWorkspace) => {
      const list = out.get(userId) ?? [];
      list.push(item);
      out.set(userId, list);
    };
    const counts = (userId: string, workspaceId: string) => {
      const a = work.get(workKey(userId, workspaceId));
      return {
        actions7d: a?._count.id ?? 0,
        lastActionAt: a?._max.createdAt?.toISOString() ?? null,
      };
    };

    for (const m of members) {
      push(m.userId, {
        ...m.workspace,
        role: m.role,
        ...counts(m.userId, m.workspace.id),
      });
    }
    for (const a of activity) {
      if (memberKeys.has(workKey(a.userId, a.workspaceId))) continue;
      const w = orphanById.get(a.workspaceId);
      if (!w) continue;
      push(a.userId, { ...w, role: null, ...counts(a.userId, a.workspaceId) });
    }

    for (const list of out.values()) {
      list.sort(
        (x, y) => y.actions7d - x.actions7d || x.name.localeCompare(y.name),
      );
    }
    return out;
  }

  /**
   * Platform totals for the Activity Log header, over the same 7 days as the
   * per-user figures: who signed in, and which workspaces people worked in
   * (ranked by actions, with distinct active users). Deleted users and
   * deleted workspaces are never counted.
   */
  async activitySummary() {
    const since = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
    const loginWhere = {
      action: 'LOGIN' as const,
      createdAt: { gte: since },
      user: { deletedAt: null },
    };

    const [loginUsers, logins7d, activity] = await Promise.all([
      this.prisma.authLog.groupBy({ by: ['userId'], where: loginWhere }),
      this.prisma.authLog.count({ where: loginWhere }),
      this.prisma.workspaceLog.groupBy({
        by: ['workspaceId', 'userId'],
        where: { createdAt: { gte: since }, workspace: { deletedAt: null } },
        _count: { id: true },
        _max: { createdAt: true },
      }),
    ]);

    const byWorkspace = new Map<
      string,
      { users: Set<string>; actions: number; last: Date | null }
    >();
    for (const a of activity) {
      const agg = byWorkspace.get(a.workspaceId) ?? {
        users: new Set<string>(),
        actions: 0,
        last: null,
      };
      agg.users.add(a.userId);
      agg.actions += a._count.id;
      const at = a._max.createdAt;
      if (at && (!agg.last || at > agg.last)) agg.last = at;
      byWorkspace.set(a.workspaceId, agg);
    }

    const ids = [...byWorkspace.keys()];
    const workspaces =
      ids.length > 0
        ? await this.prisma.workspace.findMany({
            where: { id: { in: ids }, deletedAt: null },
            select: { id: true, name: true, icon: true, color: true },
          })
        : [];

    const ranked = workspaces
      .map((w) => {
        const agg = byWorkspace.get(w.id)!;
        return {
          ...w,
          activeUsers: agg.users.size,
          actions7d: agg.actions,
          lastActionAt: agg.last?.toISOString() ?? null,
        };
      })
      .sort((x, y) => y.actions7d - x.actions7d || x.name.localeCompare(y.name))
      .slice(0, SUMMARY_WORKSPACE_LIMIT);

    return {
      statusCode: 200,
      message: 'Activity summary fetched',
      type: 'SUCCESS',
      data: {
        signedInUsers7d: loginUsers.length,
        logins7d,
        activeUsers7d: new Set(activity.map((a) => a.userId)).size,
        activeWorkspaces7d: ids.length,
        actions7d: activity.reduce((n, a) => n + a._count.id, 0),
        workspaces: ranked,
      },
    };
  }

  async listUsers(args: AdminUserQueryDto) {
    const { page, limit, search, role, status } = args;

    const where: PrismaTypes.UserWhereInput = {
      ...(search
        ? {
            OR: [
              { email: { contains: search, mode: 'insensitive' } },
              { firstName: { contains: search, mode: 'insensitive' } },
              { lastName: { contains: search, mode: 'insensitive' } },
            ],
          }
        : {}),
      ...(role ? { role } : {}),
      ...(status === 'blocked'
        ? { blockedAt: { not: null }, deletedAt: null }
        : status === 'deleted'
          ? { deletedAt: { not: null } }
          : status === 'active'
            ? { blockedAt: null, deletedAt: null }
            : { deletedAt: null }),
    };

    const [items, total] = await this.prisma.$transaction([
      this.prisma.user.findMany({
        where,
        select: {
          id: true,
          email: true,
          firstName: true,
          lastName: true,
          company: true,
          role: true,
          createdAt: true,
          blockedAt: true,
          deletedAt: true,
          _count: { select: { workspaces: true } },
          // Live AND expired, with the period: the page shows how long is
          // left, or when the plan ended. A few rows, newest first; the one
          // to show is picked below.
          subscriptions: {
            where: { status: { in: [...PLAN_STATUSES] } },
            select: {
              status: true,
              startDate: true,
              endDate: true,
              plan: { select: { id: true, name: true } },
            },
            orderBy: { createdAt: 'desc' },
            take: 5,
          },
        },
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.prisma.user.count({ where }),
    ]);

    return {
      statusCode: 200,
      message: 'Users fetched successfully',
      type: 'SUCCESS',
      data: {
        items: items.map((u) => ({
          ...u,
          // One entry: the current plan, or the latest one that ended.
          subscriptions: pickCurrentPlan(u.subscriptions),
        })),
        total,
        page,
        limit,
      },
    };
  }

  /**
   * Platform plan totals for the User Management header. Paid plans only:
   * FREE never expires a user's access (the sweep never touches it). One count
   * per person, by their best paid plan: running beats expired, so a renewed
   * user is running, not expired. "Ending soon" uses the sweep's own first
   * threshold band (30 days).
   */
  async usersSummary() {
    const now = new Date();
    const [totalUsers, paid] = await Promise.all([
      this.prisma.user.count({ where: { deletedAt: null } }),
      this.prisma.subscription.findMany({
        where: {
          status: { in: [...PLAN_STATUSES] },
          plan: { name: { not: FREE_PLAN_NAME } },
          user: { deletedAt: null },
        },
        select: { userId: true, status: true, endDate: true },
      }),
    ]);

    // Per person: the largest days-left among paid plans that are really live.
    const best = new Map<string, number | 'expired'>();
    for (const s of paid) {
      const left = daysLeftOf(s.endDate, now);
      const live = s.status !== 'EXPIRED' && left > 0;
      const prev = best.get(s.userId);
      if (live) {
        best.set(
          s.userId,
          prev === undefined || prev === 'expired'
            ? left
            : Math.max(prev, left),
        );
      } else if (prev === undefined) {
        best.set(s.userId, 'expired');
      }
    }

    let paidRunning = 0;
    let endingSoon = 0;
    let expired = 0;
    for (const v of best.values()) {
      if (v === 'expired') expired += 1;
      else {
        paidRunning += 1;
        if (v <= ENDING_SOON_DAYS) endingSoon += 1;
      }
    }

    return {
      statusCode: 200,
      message: 'Users summary fetched',
      type: 'SUCCESS',
      data: { totalUsers, paidRunning, endingSoon, expired },
    };
  }

  async updateUserRole(
    actorId: string,
    targetId: string,
    args: UpdateUserRoleDto,
  ) {
    if (actorId === targetId) {
      throw new AppException({
        statusCode: 400,
        message: 'Cannot change your own role',
        type: 'ERROR',
      });
    }
    const user = await this.prisma.user.update({
      where: { id: targetId },
      data: { role: args.role },
      select: { id: true, email: true, role: true },
    });
    return {
      statusCode: 200,
      message: 'User role updated',
      type: 'SUCCESS',
      data: user,
    };
  }

  async toggleBlockUser(actorId: string, targetId: string) {
    const current = await this.prisma.user.findUniqueOrThrow({
      where: { id: targetId },
      select: { blockedAt: true, deletedAt: true },
    });

    if (current.deletedAt) {
      throw new AppException({
        statusCode: 400,
        message: 'Cannot block a deleted user',
        type: 'ERROR',
      });
    }

    const user = await this.prisma.user.update({
      where: { id: targetId },
      data: { blockedAt: current.blockedAt ? null : new Date() },
      select: { id: true, email: true, blockedAt: true },
    });

    return {
      statusCode: 200,
      message: user.blockedAt ? 'User blocked' : 'User unblocked',
      type: 'SUCCESS',
    };
  }

  async softDeleteUser(actorId: string, targetId: string) {
    const currentUser = await this.prisma.user.findUniqueOrThrow({
      where: { id: targetId },
      select: { deletedAt: true, email: true },
    });
    if (currentUser.deletedAt) {
      throw new AppException({
        statusCode: 400,
        message: 'User already deleted',
        type: 'ERROR',
      });
    }
    const scrambledEmail = `${currentUser.email}.deleted.${Date.now()}`;

    await this.prisma.user.update({
      where: { id: targetId },
      data: { deletedAt: new Date(), email: scrambledEmail },
      select: { id: true, email: true, deletedAt: true },
    });

    //TODO

    return {
      statusCode: 200,
      message: 'User deleted',
      type: 'SUCCESS',
    };
  }
}
