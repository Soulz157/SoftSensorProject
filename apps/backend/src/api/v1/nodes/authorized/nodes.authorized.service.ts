import { Injectable } from '@nestjs/common';
import { AppException } from '@softsensor/common';
import { PrismaService } from '@softsensor/prisma';
import { logEntry } from '@/lib/workspace-log';
import { z } from 'zod';
import { NodeDataSchema } from './dto/nodes.authorized.dto';

/** A node's display name out of its JSON `data`; undefined when it has none. */
function nodeName(data: unknown): string | undefined {
  const name = (data as { name?: unknown } | null)?.name;
  return typeof name === 'string' && name ? name : undefined;
}

@Injectable()
export class NodesAuthorizedService {
  constructor(private readonly prisma: PrismaService) {}

  private async assertHasAccess(
    workspaceId: string,
    userId: string,
    userRole: string,
  ) {
    if (userRole === 'ADMIN') return;

    const workspace = await this.prisma.workspace.findFirst({
      where: { id: workspaceId, ownerId: userId },
      select: { id: true },
    });

    if (workspace) return;

    const member = await this.prisma.workspaceMember.findFirst({
      where: { workspaceId, userId },
    });

    if (!member) {
      throw new AppException({
        statusCode: 403,
        message: 'Forbidden',
        type: 'ERROR',
      });
    }
  }

  private async assertCanEditCanvas(workspaceId: string, userId: string) {
    const workspace = await this.prisma.workspace.findFirst({
      where: { id: workspaceId, ownerId: userId },
      select: { id: true },
    });

    if (workspace) return;

    const member = await this.prisma.workspaceMember.findFirst({
      where: { workspaceId, userId },
    });

    if (!member || member.role === 'VIEWER') {
      throw new AppException({
        statusCode: 403,
        message: 'Forbidden: editor access required',
        type: 'ERROR',
      });
    }
  }

  async listByWorkspace(
    workspaceId: string,
    userId: string,
    userRole: string,
    planId?: string,
  ) {
    await this.assertHasAccess(workspaceId, userId, userRole);

    const nodes = await this.prisma.nodes.findMany({
      where: { workspaceId, ...(planId ? { planId } : {}) },
      include: { models: true },
      orderBy: { createdAt: 'asc' },
    });

    return {
      statusCode: 200,
      message: 'Nodes fetched successfully',
      type: 'SUCCESS' as const,
      data: nodes,
    };
  }

  async createNodeService(
    workspaceId: string,
    planId: string,
    userId: string,
    data: z.infer<typeof NodeDataSchema>,
  ) {
    await this.assertCanEditCanvas(workspaceId, userId);

    const node = await this.prisma.$transaction(async (tx) => {
      const created = await tx.nodes.create({
        data: { workspaceId, planId, data },
        include: { models: true },
      });
      await logEntry(tx, {
        workspaceId,
        userId,
        action: 'NODE_ADDED',
        details: { subject: nodeName(created.data) },
      });
      return created;
    });

    return {
      statusCode: 201,
      message: 'Node created successfully',
      type: 'SUCCESS' as const,
      data: node,
    };
  }

  async updateNodeService(
    nodeId: string,
    userId: string,
    data:
      | z.infer<typeof NodeDataSchema>
      | Partial<z.infer<typeof NodeDataSchema>>,
  ) {
    const existing = await this.prisma.nodes.findUnique({
      where: { id: nodeId },
    });

    if (!existing) {
      throw new AppException({
        statusCode: 404,
        message: 'Node not found',
        type: 'ERROR',
      });
    }

    await this.assertCanEditCanvas(existing.workspaceId, userId);

    const existingData = (existing.data ?? {}) as Record<string, unknown>;
    const merged = { ...existingData, ...data };

    // A drag or a status refresh also lands here: only a rename is a change
    // worth a line in the trail.
    const before = nodeName(existing.data);
    const after = nodeName(merged);
    const renamed = before !== after;
    const updated = await this.prisma.$transaction(async (tx) => {
      const next = await tx.nodes.update({
        where: { id: nodeId },
        data: { data: merged },
        include: { models: true },
      });
      if (renamed) {
        await logEntry(tx, {
          workspaceId: existing.workspaceId,
          userId,
          action: 'NODE_UPDATED',
          details: {
            subject: after,
            changed: [{ field: 'name', from: before, to: after }],
          },
        });
      }
      return next;
    });

    return {
      statusCode: 200,
      message: 'Node updated successfully',
      type: 'SUCCESS' as const,
      data: updated,
    };
  }

  async deleteNodeService(nodeId: string, userId: string) {
    const existing = await this.prisma.nodes.findUnique({
      where: { id: nodeId },
    });

    if (!existing) {
      throw new AppException({
        statusCode: 404,
        message: 'Node not found',
        type: 'ERROR',
      });
    }

    await this.assertCanEditCanvas(existing.workspaceId, userId);

    // Was logged as the workspace's own DELETED (reading as "deleted the
    // workspace"); it has its own action now.
    await this.prisma.$transaction([
      this.prisma.nodes.delete({ where: { id: nodeId } }),
      logEntry(this.prisma, {
        workspaceId: existing.workspaceId,
        userId,
        action: 'NODE_REMOVED',
        details: { subject: nodeName(existing.data) },
      }),
    ]);

    return {
      statusCode: 200,
      message: 'Node deleted successfully',
      type: 'SUCCESS' as const,
      data: null,
    };
  }
}
