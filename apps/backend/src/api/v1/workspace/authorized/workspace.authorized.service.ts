import { Injectable } from '@nestjs/common';
import { deriveNodeSummary, type NodeSummary } from '@/lib/node-summary';
import { AppException } from '@softsensor/common';
import {
  assertWorkspaceCapacity,
  buildQuota,
  buildWorkspaceSlotQuota,
  loadWorkspaceLimits,
} from '@/lib/workspace-limits';
import { PrismaService } from '@softsensor/prisma';
import {
  activityNames,
  noteIfAtLimit,
  recordActivityWith,
} from '@/lib/activity';
import {
  ACTIVITY,
  changedWorkspaceFields,
  personName,
} from '@/lib/activity-events';
import { logEntry, workspaceSettingChanges } from '@/lib/workspace-log';
import { deriveDeployStatuses, overlayDeployStatus } from '@/lib/deploy-status';
import { writeFile, mkdir } from 'fs/promises';
import { extname, join } from 'path';
import type { FastifyRequest } from 'fastify';
import type {
  InviteMemberDto,
  UpdateMemberRoleDto,
} from './dto/workspace.authorized.dto';
import { UpdateWorkspaceRequestDto } from '../admin/dto/workspace.admin.dto';
import {
  inviteBlocker,
  memberManagement,
  resolvePermissionsForChange,
  roleChangeBlocker,
  type MemberManagement,
} from '@/lib/workspace-permission';

@Injectable()
export class WorkspaceAuthorizedService {
  constructor(private readonly prisma: PrismaService) {}

  private async assertIsOwner(workspaceId: string, userId: string) {
    const workspace = await this.prisma.workspace.findUnique({
      where: { id: workspaceId },
      select: { ownerId: true },
    });

    if (!workspace) {
      throw new AppException({
        statusCode: 404,
        message: 'Workspace not found',
        type: 'ERROR',
      });
    }

    if (workspace.ownerId === userId) return;

    const member = await this.prisma.workspaceMember.findUnique({
      where: { workspaceId_userId: { workspaceId, userId } },
      select: { role: true },
    });

    if (!member || member.role !== 'OWNER') {
      throw new AppException({
        statusCode: 403,
        message: 'Only workspace owners can perform this action',
        type: 'ERROR',
      });
    }
  }

  /**
   * MODEL-SERVE-034. What the caller may do to this workspace's member list:
   * the creator and OWNER rows have everything, a STAFF row what an owner
   * granted (MEMBER_ROLE_ASSIGN / MEMBER_INVITE). 404 when the workspace is
   * missing; the caller turns a refusal into a 403 with the reason.
   */
  private async resolveMemberManagement(
    workspaceId: string,
    userId: string,
  ): Promise<MemberManagement> {
    const workspace = await this.prisma.workspace.findUnique({
      where: { id: workspaceId },
      select: { ownerId: true },
    });

    if (!workspace) {
      throw new AppException({
        statusCode: 404,
        message: 'Workspace not found',
        type: 'ERROR',
      });
    }

    const member =
      workspace.ownerId === userId
        ? null
        : await this.prisma.workspaceMember.findUnique({
            where: { workspaceId_userId: { workspaceId, userId } },
            select: { role: true, permissions: true },
          });

    return memberManagement({
      isWorkspaceOwner: workspace.ownerId === userId,
      member,
    });
  }

  async assertHasAccess(workspaceId: string, userId: string, userRole: string) {
    if (userRole === 'ADMIN') return;

    const workspace = await this.prisma.workspace.findUnique({
      where: { id: workspaceId, deletedAt: null },
      select: { ownerId: true },
    });

    if (!workspace) {
      throw new AppException({
        statusCode: 404,
        message: 'Workspace not found',
        type: 'ERROR',
      });
    }

    if (workspace.ownerId === userId) return;

    const member = await this.prisma.workspaceMember.findUnique({
      where: { workspaceId_userId: { workspaceId, userId } },
    });

    if (!member) {
      throw new AppException({
        statusCode: 403,
        message: 'Access denied',
        type: 'ERROR',
      });
    }
  }

  private deriveNodeSummary(nodes: { data: unknown }[]): NodeSummary {
    return deriveNodeSummary(nodes);
  }

  async getAllWorkspaces(user: Auth.UserPayload) {
    const where =
      user.role === 'ADMIN'
        ? { deletedAt: null }
        : {
            deletedAt: null,
            OR: [
              { ownerId: user.id },
              { members: { some: { userId: user.id } } },
            ],
          };
    const workspaces = await this.prisma.workspace.findMany({
      where,
      select: {
        id: true,
        color: true,
        name: true,
        icon: true,
        thumbnailUrl: true,
        ownerId: true,
        updatedAt: true,
        _count: {
          select: {
            members: true,
            models: true,
            plans: true,
            datasets: true,
          },
        },
        nodes: { select: { data: true } },
      },
    });

    const data = workspaces.map(({ nodes, _count, ...ws }) => ({
      ...ws,
      _count,
      modelsCount: _count.models,
      plantsCount: _count.plans,
      datasetsCount: _count.datasets,
      ...this.deriveNodeSummary(nodes),
    }));

    return {
      statusCode: 200,
      message: 'ดึงข้อมูล workspace สำเร็จ',
      type: 'SUCCESS',
      data,
    };
  }

  /** MODEL-SERVE-041. Owned workspaces against the caller's plan cap. */
  async getMyWorkspaceQuota(user: Auth.UserPayload) {
    const workspaces = await buildWorkspaceSlotQuota(this.prisma, user);
    return {
      statusCode: 200,
      message: 'Workspace quota fetched successfully',
      type: 'SUCCESS' as const,
      data: { workspaces },
    };
  }

  async getWorkspaceById(id: string, user: Auth.UserPayload) {
    if (!user) {
      throw new AppException({
        statusCode: 401,
        message: 'Unauthorized',
        type: 'ERROR',
      });
    }
    const workspace = await this.prisma.workspace.findUnique({
      where: { id, deletedAt: null },
      select: {
        id: true,
        color: true,
        name: true,
        icon: true,
        thumbnailUrl: true,
        // MODEL-SERVE-035: read-only here, so the Members page can show 4 / 5.
        maxModels: true,
        maxMembers: true,
        createdAt: true,
        updatedAt: true,
        // MODEL-SERVE-040: name only — this route has no membership check, so
        // the owner's e-mail must not ride along.
        owner: { select: { firstName: true, lastName: true } },
        _count: { select: { members: true, models: true } },
      },
    });

    if (!workspace) {
      throw new AppException({
        statusCode: 404,
        message: 'Workspace not found',
        type: 'ERROR',
      });
    }

    // MODEL-SERVE-040. Effective caps: an admin override, else the owner's
    // plan quota — with where each came from.
    const loaded = await loadWorkspaceLimits(this.prisma, id);
    const quota = loaded
      ? buildQuota(loaded.resolved, workspace._count)
      : undefined;

    return {
      statusCode: 200,
      message: 'ดึงข้อมูล workspace สำเร็จ',
      type: 'SUCCESS' as const,
      data: { ...workspace, quota },
    };
  }

  async getWorkspaceModels(id: string, userId: string, userRole: string) {
    await this.assertHasAccess(id, userId, userRole);

    const models = await this.prisma.model.findMany({
      where: { workspaceId: id },
      orderBy: { updatedAt: 'desc' },
    });

    // MODEL-SERVE-006-T12. Same derived-deployStatus overlay
    // getModelsService applies — one batched query, keeping this endpoint's
    // notion of "is this deployed" consistent with the other model-list
    // response.
    const statuses = await deriveDeployStatuses(
      this.prisma,
      models.map((m) => m.id),
    );
    return {
      statusCode: 200,
      message: 'Workspace models fetched successfully',
      type: 'SUCCESS' as const,
      data: models.map((m) => overlayDeployStatus(m, statuses[m.id])),
    };
  }

  async deleteWorkspace(id: string, userId: string) {
    const workspace = await this.prisma.workspace.findUnique({
      where: { id },
      select: { ownerId: true, deletedAt: true },
    });

    if (!workspace || workspace.deletedAt !== null) {
      throw new AppException({
        statusCode: 404,
        message: 'Workspace not found',
        type: 'ERROR',
      });
    }

    if (workspace.ownerId !== userId) {
      throw new AppException({
        statusCode: 403,
        message: 'Only the workspace creator can delete this workspace',
        type: 'ERROR',
      });
    }
    await this.prisma.$transaction([
      this.prisma.workspace.update({
        where: { id },
        data: { deletedAt: new Date() },
      }),
      logEntry(this.prisma, {
        workspaceId: id,
        userId,
        action: 'DELETED',
      }),
    ]);

    // After the commit, best-effort. Soft delete keeps the members, so the
    // WORKSPACE row still reaches them; admins get their own copy.
    await recordActivityWith(this.prisma, async () => {
      const n = await activityNames(this.prisma, id, [userId]);
      const payload = {
        workspaceName: n.workspaceName,
        actorName: n.person(userId),
      };
      return [
        {
          kind: ACTIVITY.WORKSPACE_DELETED,
          audience: 'WORKSPACE',
          workspaceId: id,
          actorId: userId,
          payload,
        },
        {
          kind: ACTIVITY.WORKSPACE_DELETED,
          audience: 'ADMIN',
          workspaceId: id,
          actorId: userId,
          payload,
        },
      ];
    });

    return {
      statusCode: 200,
      message: 'Workspace deleted',
      type: 'SUCCESS' as const,
      data: null,
    };
  }

  async listMembers(workspaceId: string, userId: string, userRole: string) {
    await this.assertHasAccess(workspaceId, userId, userRole);

    const members = await this.prisma.workspaceMember.findMany({
      where: { workspaceId },
      include: {
        user: {
          select: { id: true, firstName: true, lastName: true, email: true },
        },
      },
      orderBy: { createdAt: 'asc' },
    });

    return {
      statusCode: 200,
      message: 'Members fetched successfully',
      type: 'SUCCESS' as const,
      data: members,
    };
  }

  async inviteMember(
    workspaceId: string,
    actorId: string,
    dto: InviteMemberDto,
  ) {
    const access = await this.resolveMemberManagement(workspaceId, actorId);
    const blocker = inviteBlocker(access, dto.role);
    if (blocker) {
      throw new AppException({
        statusCode: 403,
        message: blocker,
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

    const member = await this.prisma.$transaction(async (tx) => {
      // MODEL-SERVE-035: refuse when the workspace is at its member limit.
      await assertWorkspaceCapacity(tx, workspaceId, 'members');
      const created = await tx.workspaceMember.create({
        data: { workspaceId, userId: target.id, role: dto.role },
        include: {
          user: {
            select: { id: true, firstName: true, lastName: true, email: true },
          },
        },
      });
      // In the same transaction: the member exists only if the log row does.
      await logEntry(tx, {
        workspaceId,
        userId: actorId,
        action: 'MEMBER_INVITED',
        details: { target: personName(created.user), to: dto.role },
      });
      return created;
    });

    await recordActivityWith(this.prisma, async () => {
      const n = await activityNames(this.prisma, workspaceId, [
        actorId,
        target.id,
      ]);
      return [
        {
          kind: ACTIVITY.ADDED_TO_WORKSPACE,
          audience: 'ACCOUNT',
          userId: target.id,
          workspaceId,
          actorId,
          payload: {
            workspaceName: n.workspaceName,
            actorName: n.person(actorId),
            role: dto.role,
          },
        },
        {
          kind: ACTIVITY.MEMBER_JOINED,
          audience: 'WORKSPACE',
          workspaceId,
          managersOnly: true,
          actorId,
          // They have their own "added you" — not also "X joined".
          hiddenFrom: [target.id],
          payload: {
            workspaceName: n.workspaceName,
            actorName: n.person(actorId),
            targetName: n.person(target.id),
            role: dto.role,
          },
        },
      ];
    });
    await noteIfAtLimit(this.prisma, workspaceId, 'members', actorId);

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
    actorId: string,
    dto: UpdateMemberRoleDto,
  ) {
    const access = await this.resolveMemberManagement(workspaceId, actorId);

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

    const blocker = roleChangeBlocker({
      access,
      actorUserId: actorId,
      target: member,
      nextRole: dto.role,
    });
    if (blocker) {
      throw new AppException({
        statusCode: 403,
        message: blocker,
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
        data: {
          role: dto.role,
          permissions: resolvePermissionsForChange({
            access,
            current: member.permissions,
            requested: dto.permissions,
            nextRole: dto.role,
          }),
        },
        include: {
          user: {
            select: { id: true, firstName: true, lastName: true, email: true },
          },
        },
      });
      await logEntry(tx, {
        workspaceId,
        userId: actorId,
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
      const n = await activityNames(this.prisma, workspaceId, [actorId]);
      return [
        {
          kind: ACTIVITY.WORKSPACE_ROLE_CHANGED,
          audience: 'ACCOUNT',
          userId: member.userId,
          workspaceId,
          actorId,
          payload: {
            workspaceName: n.workspaceName,
            actorName: n.person(actorId),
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

  async removeMember(workspaceId: string, memberId: string, actorId: string) {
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

    if (member.userId !== actorId) {
      await this.assertIsOwner(workspaceId, actorId);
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

    // `Workspace.ownerId` grants owner access on its own (assertIsOwner,
    // the workspace list), so the primary owner leaving must hand it over in
    // the same transaction, or they would keep full access after "leaving".
    const workspace = await this.prisma.workspace.findUnique({
      where: { id: workspaceId },
      select: { ownerId: true },
    });
    let newOwnerId: string | null = null;
    if (workspace?.ownerId === member.userId) {
      const heir = await this.prisma.workspaceMember.findFirst({
        where: { workspaceId, role: 'OWNER', id: { not: memberId } },
        orderBy: { createdAt: 'asc' },
        select: { userId: true },
      });
      if (!heir) {
        throw new AppException({
          statusCode: 400,
          message:
            'The workspace owner cannot leave until another member is an Owner.',
          type: 'ERROR',
        });
      }
      newOwnerId = heir.userId;
    }

    // A member leaving on their own is a different line from being removed.
    const left = member.userId === actorId;
    await this.prisma.$transaction([
      ...(newOwnerId
        ? [
            this.prisma.workspace.update({
              where: { id: workspaceId },
              data: { ownerId: newOwnerId },
            }),
          ]
        : []),
      this.prisma.workspaceMember.delete({ where: { id: memberId } }),
      logEntry(this.prisma, {
        workspaceId,
        userId: actorId,
        action: left ? 'MEMBER_LEFT' : 'MEMBER_REMOVED',
        details: { target: personName(member.user) },
      }),
    ]);

    // The removed member is no longer one, so their notice is ACCOUNT. A
    // member leaving on their own tells only the managers.
    await recordActivityWith(this.prisma, async () => {
      const n = await activityNames(this.prisma, workspaceId, [
        actorId,
        member.userId,
      ]);
      const payload = {
        workspaceName: n.workspaceName,
        actorName: n.person(actorId),
        targetName: n.person(member.userId),
      };
      return [
        ...(left
          ? []
          : [
              {
                kind: ACTIVITY.REMOVED_FROM_WORKSPACE,
                audience: 'ACCOUNT' as const,
                userId: member.userId,
                workspaceId,
                actorId,
                payload,
              },
            ]),
        {
          kind: left ? ACTIVITY.MEMBER_LEFT : ACTIVITY.MEMBER_REMOVED,
          audience: 'WORKSPACE',
          workspaceId,
          managersOnly: true,
          actorId,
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

  async updateWorkspaceService(
    id: string,
    user: Auth.UserPayload,
    args: UpdateWorkspaceRequestDto,
  ) {
    const workspace = await this.prisma.workspace.findUnique({
      where: { id },
      select: {
        id: true,
        ownerId: true,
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

    const isAdmin = user.role === 'ADMIN';
    if (workspace.ownerId !== user.id && !isAdmin) {
      const member = await this.prisma.workspaceMember.findUnique({
        where: { workspaceId_userId: { workspaceId: id, userId: user.id } },
      });
      if (!member || member.role === 'VIEWER') {
        throw new AppException({
          statusCode: 403,
          message: 'Only workspace editors can update this workspace',
          type: 'ERROR',
        });
      }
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

    await recordActivityWith(this.prisma, async () => {
      const n = await activityNames(this.prisma, id, [user.id]);
      return [
        {
          kind: ACTIVITY.WORKSPACE_UPDATED,
          audience: 'WORKSPACE',
          workspaceId: id,
          actorId: user.id,
          payload: {
            workspaceName: n.workspaceName,
            actorName: n.person(user.id),
            changed: changedWorkspaceFields({ name, color, icon, description }),
          },
        },
      ];
    });

    return {
      statusCode: 200,
      message: 'Workspace updated successfully',
      type: 'SUCCESS' as const,
    };
  }

  async uploadThumbnail(
    workspaceId: string,
    userId: string,
    userRole: string,
    req: FastifyRequest,
  ) {
    await this.assertHasAccess(workspaceId, userId, userRole);

    const data = await req.file();
    if (!data) {
      throw new AppException({
        statusCode: 400,
        message: 'No file uploaded',
        type: 'ERROR',
      });
    }

    const allowed = ['image/jpeg', 'image/png', 'image/webp'];
    if (!allowed.includes(data.mimetype)) {
      throw new AppException({
        statusCode: 400,
        message: 'Only JPEG, PNG, and WebP images are allowed',
        type: 'ERROR',
      });
    }

    const ext = extname(data.filename) || '.jpg';
    const uploadDir = join(process.cwd(), 'uploads', 'workspaces');
    await mkdir(uploadDir, { recursive: true });

    const filename = `${workspaceId}${ext}`;
    await writeFile(join(uploadDir, filename), await data.toBuffer());

    const thumbnailUrl = `/uploads/workspaces/${filename}`;
    await this.prisma.$transaction([
      this.prisma.workspace.update({
        where: { id: workspaceId },
        data: { thumbnailUrl },
      }),
      logEntry(this.prisma, {
        workspaceId,
        userId,
        action: 'UPDATED',
        details: { changed: [{ field: 'thumbnail' }] },
      }),
    ]);

    return {
      statusCode: 200,
      message: 'Thumbnail uploaded successfully',
      type: 'SUCCESS' as const,
      data: { thumbnailUrl },
    };
  }
}
