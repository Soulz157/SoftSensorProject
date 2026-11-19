import { Injectable } from '@nestjs/common';
import { logEntry, workspaceSettingChanges } from '@/lib/workspace-log';
import { AppException } from '@softsensor/common';
import {
  assertWorkspaceCapacity,
  assertWorkspaceSlot,
  buildQuota,
  loadWorkspaceLimits,
  pickLimit,
} from '@/lib/workspace-limits';
import { PrismaService } from '@softsensor/prisma';
import {
  activityNames,
  noteIfAtLimit,
  recordActivity,
  recordActivityWith,
} from '@/lib/activity';
import { ACTIVITY, personName } from '@/lib/activity-events';

/** Admin member actions carry no admin id; the notice says who in words. */
const AN_ADMIN = 'An admin';
import {
  AdminInviteMemberDto,
  AdminMoveMemberDto,
  AdminUpdateMemberRoleDto,
  AdminWorkspaceQueryDto,
  CreateWorkspaceRequestDto,
  DeleteWorkspaceRequestDto,
  UpdateWorkspaceRequestDto,
  UpdateWorkspaceLimitsDto,
} from './dto/workspace.admin.dto';
import { normalizePermissions } from '@/lib/workspace-permission';
import {
  nodeSummariesByWorkspace,
  summaryFromCounts,
} from '@/lib/node-status-counts';

/** How many alarming workspaces the dashboard queue lists. */
const ATTENTION_QUEUE_LIMIT = 10;

@Injectable()
export class WorkspaceAdminService {
  constructor(private readonly prisma: PrismaService) {}

  async listWorkspaces(args: AdminWorkspaceQueryDto) {
    const { page, limit, search } = args;
    const where = {
      deletedAt: null,
      ...(search
        ? { name: { contains: search, mode: 'insensitive' as const } }
        : {}),
    };

    const [rows, total] = await this.prisma.$transaction([
      this.prisma.workspace.findMany({
        where,
        // Explicit select (not include): the response carries exactly what
        // the DTO lists — no ownerId/description/thumbnail/deletedAt.
        select: {
          id: true,
          name: true,
          color: true,
          icon: true,
          createdAt: true,
          updatedAt: true,
          owner: {
            select: { id: true, firstName: true, lastName: true, email: true },
          },
          _count: {
            select: { models: true, plans: true, datasets: true },
          },
        },
        // Newest first, as before (the live /admin/workspaces table and the
        // move-member picker depend on it). `id` breaks ties so pagination
        // never repeats or skips a row.
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.prisma.workspace.count({ where }),
    ]);

    // Equipment roll-up for this page only, counted in the database (one
    // grouped query) — same rule as the user list's `deriveNodeSummary`,
    // without loading every node's JSON. The admin dashboard therefore needs
    // no per-workspace request, and the move-member picker (limit 100) stays
    // cheap.
    const summaries = await nodeSummariesByWorkspace(
      this.prisma,
      rows.map((r) => r.id),
    );
    const items = rows.map((ws) => ({
      ...ws,
      modelsCount: ws._count.models,
      plantsCount: ws._count.plans,
      datasetsCount: ws._count.datasets,
      ...summaryFromCounts(summaries.get(ws.id)),
    }));

    return {
      statusCode: 200,
      message: 'Workspaces fetched successfully',
      type: 'SUCCESS' as const,
      data: { items, total, page, limit },
    };
  }

  /**
   * Whole-platform summary for the admin dashboard header and attention
   * queue — NOT paginated, so the totals never describe only one page.
   * "Attention" is equipment in ALARM (the same binary rule as the user
   * list's Abnormal); model-level status is not known to the admin API.
   */
  async getSummary() {
    const rows = await this.prisma.workspace.findMany({
      where: { deletedAt: null },
      select: {
        id: true,
        name: true,
        owner: {
          select: { id: true, firstName: true, lastName: true, email: true },
        },
        _count: { select: { models: true } },
      },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
    });
    // Counted in the database for the whole platform — never every node's
    // JSON pulled into the process on each dashboard load.
    const summaries = await nodeSummariesByWorkspace(this.prisma);

    const workspaces = rows.map((ws) => ({
      ...ws,
      ...summaryFromCounts(summaries.get(ws.id)),
    }));
    const alarming = workspaces
      .filter((w) => w.status === 'alarm')
      // Worst first, so the capped queue shows the workspaces that need
      // the most attention.
      .sort(
        (a, b) => b.alarmCount - a.alarmCount || a.name.localeCompare(b.name),
      );
    const attention = alarming.slice(0, ATTENTION_QUEUE_LIMIT).map((w) => ({
      id: w.id,
      name: w.name,
      owner: w.owner,
      status: 'alarm' as const,
      alarmCount: w.alarmCount,
      warningCount: w.warningCount,
      offlineCount: w.offlineCount,
    }));

    return {
      statusCode: 200,
      message: 'Workspace summary fetched successfully',
      type: 'SUCCESS' as const,
      data: {
        total: workspaces.length,
        models: workspaces.reduce((sum, w) => sum + w._count.models, 0),
        // The true number in alarm; `attention` lists only the worst few.
        attentionTotal: alarming.length,
        attention,
      },
    };
  }

  async getWorkspaceById(id: string) {
    const workspace = await this.prisma.workspace.findUnique({
      where: { id, deletedAt: null },
      select: {
        id: true,
        name: true,
        icon: true,
        color: true,
        description: true,
        maxModels: true,
        maxMembers: true,
        createdAt: true,
        updatedAt: true,
        _count: { select: { members: true, models: true } },
        members: {
          select: {
            id: true,
            userId: true,
            role: true,
            createdAt: true,
            user: {
              select: {
                id: true,
                firstName: true,
                lastName: true,
                email: true,
              },
            },
          },
          orderBy: { createdAt: 'asc' },
        },
      },
    });

    if (!workspace) {
      throw new AppException({
        statusCode: 404,
        message: 'Workspace not found',
        type: 'ERROR',
      });
    }

    // MODEL-SERVE-040. `quota` = usage against the effective cap and where it
    // came from; `planQuota` = what the owner's plan alone gives, so the
    // limits card can say "Plan default: 30".
    const loaded = await loadWorkspaceLimits(this.prisma, id);
    const quota = loaded
      ? buildQuota(loaded.resolved, workspace._count)
      : undefined;

    return {
      statusCode: 200,
      message: 'Workspace fetched successfully',
      type: 'SUCCESS' as const,
      data: {
        ...workspace,
        quota,
        planQuota: {
          maxModels: loaded?.plan?.maxModelsPerWorkspace ?? null,
          maxMembers: loaded?.plan?.maxMembersPerWorkspace ?? null,
        },
      },
    };
  }

  async createWorkspace(
    user: Auth.UserPayload,
    args: CreateWorkspaceRequestDto,
  ) {
    const { name, color, icon } = args;

    // MODEL-SERVE-041: refuse when the user already owns as many workspaces
    // as their plan allows (admins are exempt).
    const workspace = await this.prisma.$transaction(async (tx) => {
      await assertWorkspaceSlot(tx, user);
      const created = await tx.workspace.create({
        data: {
          name,
          color,
          icon,
          ownerId: user.id,
          members: {
            create: { userId: user.id, role: 'OWNER' },
          },
        },
        // Everything the client's `Workspace` row reads. The list view appends
        // this response as-is; without `updatedAt` its "Updated" cell called
        // formatDistanceToNow(new Date(undefined)) and threw on render.
        select: {
          id: true,
          name: true,
          color: true,
          icon: true,
          ownerId: true,
          description: true,
          thumbnailUrl: true,
          createdAt: true,
          updatedAt: true,
        },
      });
      await logEntry(tx, {
        workspaceId: created.id,
        userId: user.id,
        action: 'CREATED',
        details: { subject: created.name },
      });
      return created;
    });

    // Every new workspace, for the admins (its creator never sees their own).
    await recordActivityWith(this.prisma, async () => {
      const n = await activityNames(this.prisma, null, [user.id]);
      return [
        {
          kind: ACTIVITY.WORKSPACE_CREATED,
          audience: 'ADMIN',
          workspaceId: workspace.id,
          actorId: user.id,
          payload: {
            workspaceName: workspace.name,
            actorName: n.person(user.id),
          },
        },
      ];
    });

    return {
      statusCode: 201,
      message: 'สร้าง workspace สำเร็จ',
      type: 'SUCCESS' as const,
      data: workspace,
    };
  }

  async updateWorkspace(
    id: string,
    user: Auth.UserPayload,
    args: UpdateWorkspaceRequestDto,
  ) {
    const workspace = await this.prisma.workspace.findUnique({
      where: { id },
      select: {
        id: true,
        name: true,
        color: true,
        icon: true,
        description: true,
      },
    });

    if (!workspace) {
      throw new AppException({
        statusCode: 404,
        message: 'Workspace not found',
        type: 'ERROR',
      });
    }

    const { name, color, icon, description } = args;
    const changes = workspaceSettingChanges(workspace, args);

    await this.prisma.$transaction([
      this.prisma.workspace.update({
        where: { id },
        data: {
          ...(name !== undefined && { name }),
          ...(color !== undefined && { color }),
          ...(icon !== undefined && { icon }),
          ...(description !== undefined && { description }),
        },
      }),
      // A save that changed nothing leaves no trace.
      ...(changes.length > 0
        ? [
            logEntry(this.prisma, {
              workspaceId: id,
              userId: user.id,
              action: 'UPDATED' as const,
              details: { changed: changes },
            }),
          ]
        : []),
    ]);

    return {
      statusCode: 200,
      message: 'Workspace updated successfully',
      type: 'SUCCESS' as const,
    };
  }

  async deleteWorkspace(
    user: Auth.UserPayload,
    args: DeleteWorkspaceRequestDto,
  ) {
    const { workspaceId } = args;

    const workspace = await this.prisma.workspace.findUnique({
      where: { id: workspaceId },
    });

    if (!workspace) {
      throw new AppException({
        statusCode: 404,
        message: 'Workspace not found',
        type: 'ERROR',
      });
    }

    await this.prisma.$transaction([
      this.prisma.workspace.update({
        where: { id: workspace.id },
        data: { deletedAt: new Date() },
      }),
      logEntry(this.prisma, {
        workspaceId: workspace.id,
        userId: user.id,
        action: 'DELETED',
        details: { subject: workspace.name },
      }),
    ]);

    const deletedPayload = {
      workspaceName: workspace.name,
      actorName: AN_ADMIN,
    };
    await recordActivity(this.prisma, [
      {
        kind: ACTIVITY.WORKSPACE_DELETED,
        audience: 'WORKSPACE',
        workspaceId: workspace.id,
        actorId: user.id,
        payload: deletedPayload,
      },
      {
        kind: ACTIVITY.WORKSPACE_DELETED,
        audience: 'ADMIN',
        workspaceId: workspace.id,
        actorId: user.id,
        payload: deletedPayload,
      },
    ]);

    return {
      statusCode: 200,
      message: 'Workspace deleted successfully',
      type: 'SUCCESS' as const,
    };
  }

  async inviteMember(
    workspaceId: string,
    dto: AdminInviteMemberDto,
    admin: Auth.UserPayload,
  ) {
    const workspace = await this.prisma.workspace.findUnique({
      where: { id: workspaceId, deletedAt: null },
      select: { id: true },
    });
    if (!workspace) {
      throw new AppException({
        statusCode: 404,
        message: 'Workspace not found',
        type: 'ERROR',
      });
    }

    const target = await this.prisma.user.findUnique({
      where: { email: dto.email },
      select: { id: true },
    });
    if (!target) {
      throw new AppException({
        statusCode: 404,
        message: 'User not found',
        type: 'ERROR',
      });
    }

    const existing = await this.prisma.workspaceMember.findUnique({
      where: { workspaceId_userId: { workspaceId, userId: target.id } },
    });
    if (existing) {
      throw new AppException({
        statusCode: 409,
        message: 'User is already a member',
        type: 'ERROR',
      });
    }

    // MODEL-SERVE-035: the member limit binds an admin too (raise it first).
    const member = await this.prisma.$transaction(async (tx) => {
      await assertWorkspaceCapacity(tx, workspaceId, 'members');
      const created = await tx.workspaceMember.create({
        data: { workspaceId, userId: target.id, role: dto.role },
        select: {
          id: true,
          userId: true,
          role: true,
          createdAt: true,
          user: {
            select: { id: true, firstName: true, lastName: true, email: true },
          },
        },
      });
      await logEntry(tx, {
        workspaceId,
        userId: admin.id,
        action: 'MEMBER_INVITED',
        details: { target: personName(created.user), to: dto.role },
      });
      return created;
    });

    await recordActivityWith(this.prisma, async () => {
      const n = await activityNames(this.prisma, workspaceId, [target.id]);
      return [
        {
          kind: ACTIVITY.ADDED_TO_WORKSPACE,
          audience: 'ACCOUNT',
          userId: target.id,
          workspaceId,
          payload: {
            workspaceName: n.workspaceName,
            actorName: AN_ADMIN,
            role: dto.role,
          },
        },
        {
          kind: ACTIVITY.MEMBER_JOINED,
          audience: 'WORKSPACE',
          workspaceId,
          managersOnly: true,
          hiddenFrom: [target.id],
          payload: {
            workspaceName: n.workspaceName,
            actorName: AN_ADMIN,
            targetName: n.person(target.id),
            role: dto.role,
          },
        },
      ];
    });
    await noteIfAtLimit(this.prisma, workspaceId, 'members');

    return {
      statusCode: 201,
      message: 'Member invited successfully',
      type: 'SUCCESS' as const,
      data: member,
    };
  }

  async updateMemberRole(
    workspaceId: string,
    memberId: string,
    dto: AdminUpdateMemberRoleDto,
    admin: Auth.UserPayload,
  ) {
    const member = await this.prisma.workspaceMember.findFirst({
      where: { id: memberId, workspaceId },
    });
    if (!member) {
      throw new AppException({
        statusCode: 404,
        message: 'Member not found',
        type: 'ERROR',
      });
    }

    if (member.role === 'OWNER' && dto.role !== 'OWNER') {
      const ownerCount = await this.prisma.workspaceMember.count({
        where: { workspaceId, role: 'OWNER' },
      });
      if (ownerCount <= 1) {
        throw new AppException({
          statusCode: 400,
          message: 'Cannot demote the last owner',
          type: 'ERROR',
        });
      }
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      const next = await tx.workspaceMember.update({
        where: { id: memberId },
        // Grants only mean something for a VIEWER: a role change away from
        // VIEWER clears them; staying VIEWER keeps them.
        data: {
          role: dto.role,
          permissions: normalizePermissions(dto.role, member.permissions),
        },
        select: {
          id: true,
          userId: true,
          role: true,
          createdAt: true,
          user: {
            select: { id: true, firstName: true, lastName: true, email: true },
          },
        },
      });
      await logEntry(tx, {
        workspaceId,
        userId: admin.id,
        action: 'MEMBER_ROLE_CHANGED',
        details: {
          target: personName(next.user),
          from: member.role,
          to: dto.role,
        },
      });
      return next;
    });

    await recordActivityWith(this.prisma, async () => {
      const n = await activityNames(this.prisma, workspaceId, []);
      return [
        {
          kind: ACTIVITY.WORKSPACE_ROLE_CHANGED,
          audience: 'ACCOUNT',
          userId: member.userId,
          workspaceId,
          payload: {
            workspaceName: n.workspaceName,
            actorName: AN_ADMIN,
            role: dto.role,
          },
        },
      ];
    });

    return {
      statusCode: 200,
      message: 'Member role updated',
      type: 'SUCCESS' as const,
      data: updated,
    };
  }

  async removeMember(
    workspaceId: string,
    memberId: string,
    admin: Auth.UserPayload,
  ) {
    const member = await this.prisma.workspaceMember.findFirst({
      where: { id: memberId, workspaceId },
      include: { user: { select: { firstName: true, lastName: true } } },
    });
    if (!member) {
      throw new AppException({
        statusCode: 404,
        message: 'Member not found',
        type: 'ERROR',
      });
    }

    if (member.role === 'OWNER') {
      const ownerCount = await this.prisma.workspaceMember.count({
        where: { workspaceId, role: 'OWNER' },
      });
      if (ownerCount <= 1) {
        throw new AppException({
          statusCode: 400,
          message: 'Cannot remove the last owner',
          type: 'ERROR',
        });
      }
    }

    await this.prisma.$transaction([
      this.prisma.workspaceMember.delete({ where: { id: memberId } }),
      logEntry(this.prisma, {
        workspaceId,
        userId: admin.id,
        action: 'MEMBER_REMOVED',
        details: { target: personName(member.user) },
      }),
    ]);

    await recordActivityWith(this.prisma, async () => {
      const n = await activityNames(this.prisma, workspaceId, [member.userId]);
      const payload = {
        workspaceName: n.workspaceName,
        actorName: AN_ADMIN,
        targetName: n.person(member.userId),
      };
      return [
        {
          kind: ACTIVITY.REMOVED_FROM_WORKSPACE,
          audience: 'ACCOUNT',
          userId: member.userId,
          workspaceId,
          payload,
        },
        {
          kind: ACTIVITY.MEMBER_REMOVED,
          audience: 'WORKSPACE',
          workspaceId,
          managersOnly: true,
          hiddenFrom: [member.userId],
          payload,
        },
      ];
    });

    return {
      statusCode: 200,
      message: 'Member removed',
      type: 'SUCCESS' as const,
      data: null,
    };
  }

  /**
   * MODEL-SERVE-035. Set the workspace's caps. A cap below the current count
   * is saved as asked: nothing is removed, and `assertWorkspaceCapacity`
   * refuses new adds until the count is under it. The response carries the
   * usage so the page can say "8 of 5".
   */
  async updateWorkspaceLimits(
    workspaceId: string,
    dto: UpdateWorkspaceLimitsDto,
    admin: Auth.UserPayload,
  ) {
    const existing = await this.prisma.workspace.findUnique({
      where: { id: workspaceId, deletedAt: null },
      select: { id: true, maxModels: true, maxMembers: true },
    });
    if (!existing) {
      throw new AppException({
        statusCode: 404,
        message: 'Workspace not found',
        type: 'ERROR',
      });
    }

    // A cap an admin changes is part of what the workspace's owners see and
    // may ask about: on the record, before → after.
    const cap = (v: number | null | undefined) =>
      v == null ? 'plan default' : String(v);
    const limitChanges = [
      ...(dto.maxModels !== undefined && dto.maxModels !== existing.maxModels
        ? [
            {
              field: 'model limit',
              from: cap(existing.maxModels),
              to: cap(dto.maxModels),
            },
          ]
        : []),
      ...(dto.maxMembers !== undefined && dto.maxMembers !== existing.maxMembers
        ? [
            {
              field: 'member limit',
              from: cap(existing.maxMembers),
              to: cap(dto.maxMembers),
            },
          ]
        : []),
    ];
    const [updated] = await this.prisma.$transaction([
      this.prisma.workspace.update({
        where: { id: workspaceId },
        data: { maxModels: dto.maxModels, maxMembers: dto.maxMembers },
        select: {
          maxModels: true,
          maxMembers: true,
          _count: { select: { members: true, models: true } },
        },
      }),
      ...(limitChanges.length > 0
        ? [
            logEntry(this.prisma, {
              workspaceId,
              userId: admin.id,
              action: 'UPDATED' as const,
              details: { changed: limitChanges },
            }),
          ]
        : []),
    ]);

    // MODEL-SERVE-040. Clearing a cap hands the workspace back to the
    // owner's plan, so usage is measured against the EFFECTIVE cap.
    const loaded = await loadWorkspaceLimits(this.prisma, workspaceId);
    const quota = buildQuota(
      {
        models: pickLimit(
          updated.maxModels,
          loaded?.plan?.maxModelsPerWorkspace,
        ),
        members: pickLimit(
          updated.maxMembers,
          loaded?.plan?.maxMembersPerWorkspace,
        ),
      },
      updated._count,
    );

    return {
      statusCode: 200,
      message: 'Workspace limits updated',
      type: 'SUCCESS' as const,
      data: {
        maxModels: updated.maxModels,
        maxMembers: updated.maxMembers,
        usage: { models: quota.models, members: quota.members },
        planQuota: {
          maxModels: loaded?.plan?.maxModelsPerWorkspace ?? null,
          maxMembers: loaded?.plan?.maxMembersPerWorkspace ?? null,
        },
      },
    };
  }

  async moveMember(
    sourceWorkspaceId: string,
    memberId: string,
    dto: AdminMoveMemberDto,
    admin: Auth.UserPayload,
  ) {
    const { targetWorkspaceId } = dto;

    const member = await this.prisma.workspaceMember.findFirst({
      where: { id: memberId, workspaceId: sourceWorkspaceId },
    });
    if (!member) {
      throw new AppException({
        statusCode: 404,
        message: 'Member not found',
        type: 'ERROR',
      });
    }

    if (targetWorkspaceId === sourceWorkspaceId) {
      throw new AppException({
        statusCode: 400,
        message: 'Member is already in this workspace',
        type: 'ERROR',
      });
    }

    const targetWorkspace = await this.prisma.workspace.findUnique({
      where: { id: targetWorkspaceId, deletedAt: null },
      select: { id: true, name: true },
    });
    if (!targetWorkspace) {
      throw new AppException({
        statusCode: 404,
        message: 'Target workspace not found',
        type: 'ERROR',
      });
    }

    const existing = await this.prisma.workspaceMember.findUnique({
      where: {
        workspaceId_userId: {
          workspaceId: targetWorkspaceId,
          userId: member.userId,
        },
      },
    });
    if (existing) {
      throw new AppException({
        statusCode: 409,
        message: 'User is already a member of the target workspace',
        type: 'ERROR',
      });
    }

    if (member.role === 'OWNER') {
      const ownerCount = await this.prisma.workspaceMember.count({
        where: { workspaceId: sourceWorkspaceId, role: 'OWNER' },
      });
      if (ownerCount <= 1) {
        throw new AppException({
          statusCode: 400,
          message: 'Cannot move the last owner',
          type: 'ERROR',
        });
      }
    }

    // MODEL-SERVE-035: the TARGET workspace gains a member, so its limit binds.
    const sourceName = (
      await this.prisma.workspace.findUnique({
        where: { id: sourceWorkspaceId },
        select: { name: true },
      })
    )?.name;
    const moved = await this.prisma.$transaction(async (tx) => {
      await assertWorkspaceCapacity(tx, targetWorkspaceId, 'members');
      const next = await tx.workspaceMember.update({
        where: { id: memberId },
        // Grants were given by the SOURCE workspace's owner; they do not travel.
        data: { workspaceId: targetWorkspaceId, permissions: [] },
        select: {
          id: true,
          userId: true,
          role: true,
          createdAt: true,
          user: {
            select: { id: true, firstName: true, lastName: true, email: true },
          },
        },
      });
      // The move is in BOTH workspaces' trails: out of one, into the other.
      const details = {
        target: personName(next.user),
        from: sourceName,
        to: targetWorkspace.name,
      };
      await logEntry(tx, {
        workspaceId: sourceWorkspaceId,
        userId: admin.id,
        action: 'MEMBER_MOVED',
        details,
      });
      await logEntry(tx, {
        workspaceId: targetWorkspaceId,
        userId: admin.id,
        action: 'MEMBER_MOVED',
        details,
      });
      return next;
    });

    await recordActivityWith(this.prisma, async () => {
      const n = await activityNames(this.prisma, targetWorkspaceId, []);
      return [
        {
          kind: ACTIVITY.ADDED_TO_WORKSPACE,
          audience: 'ACCOUNT',
          userId: moved.userId,
          workspaceId: targetWorkspaceId,
          payload: {
            workspaceName: n.workspaceName,
            actorName: AN_ADMIN,
            role: moved.role,
          },
        },
      ];
    });
    await noteIfAtLimit(this.prisma, targetWorkspaceId, 'members');

    return {
      statusCode: 200,
      message: 'Member moved',
      type: 'SUCCESS' as const,
      data: moved,
    };
  }
}
