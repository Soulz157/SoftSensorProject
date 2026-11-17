import { logEntry } from '@/lib/workspace-log';
import { Injectable } from '@nestjs/common';
import {
  PrismaService,
  PrismaTypes,
  type PrismaModels,
} from '@softsensor/prisma';
import { AppException } from '@softsensor/common';
import { encryptSecret } from '@/lib/crypto';
import { dataSourceAccessWhere } from '@/lib/data-source-access';
import { activityNames, recordActivityWith } from '@/lib/activity';
import { ACTIVITY } from '@/lib/activity-events';
import type {
  CreateDataSourceDto,
  UpdateDataSourceDto,
} from './dto/data-source.authorized.dto';

type DataSourceWithUser = PrismaModels.DataSourceModel & {
  createdBy: Pick<PrismaModels.UserModel, 'firstName' | 'lastName'>;
};

@Injectable()
export class DataSourceAuthorizedService {
  constructor(private readonly prisma: PrismaService) {}

  private mapToResponse(item: DataSourceWithUser, userId: string) {
    const canManage = item.createdById === userId;
    return {
      id: item.id,
      name: item.name,
      type: item.type,
      host: item.host,
      // A teammate can query through a shared source but never sees its
      // login — only the creator (who can edit it) gets the username back.
      username: canManage ? item.username : '',
      dbName: item.dbName,
      config: item.config ?? null,
      status: item.status,
      lastUsed: item.updatedAt.toISOString().split('T')[0] ?? '',
      createdBy:
        [item.createdBy.firstName, item.createdBy.lastName]
          .filter(Boolean)
          .join(' ') || 'Unknown',
      workspaceId: item.workspaceId,
      canManage,
    };
  }

  /**
   * A source can only be shared into a workspace the caller belongs to. An
   * ADMIN is exempt, as on every other workspace check: the workspace picker
   * lists every workspace to an admin, so a membership rule here refused
   * most of what the picker offered with "Workspace not found".
   */
  private async assertWorkspaceMember(
    workspaceId: string,
    userId: string,
    userRole?: string,
  ) {
    const workspace = await this.prisma.workspace.findFirst({
      where: {
        id: workspaceId,
        deletedAt: null,
        ...(userRole !== 'ADMIN' && {
          OR: [{ ownerId: userId }, { members: { some: { userId } } }],
        }),
      },
      select: { id: true },
    });
    if (!workspace) {
      throw new AppException({
        statusCode: 404,
        message: 'Workspace not found',
        type: 'ERROR',
      });
    }
  }

  private toJsonInput(
    config: Record<string, unknown> | undefined,
  ): PrismaTypes.InputJsonValue | undefined {
    return config === undefined
      ? undefined
      : (config as PrismaTypes.InputJsonValue);
  }

  async listDataSourceService(userId: string, workspaceId?: string) {
    const items = await this.prisma.dataSource.findMany({
      where: {
        ...dataSourceAccessWhere(userId),
        ...(workspaceId && { workspaceId }),
      },
      include: { createdBy: { select: { firstName: true, lastName: true } } },
      orderBy: { createdAt: 'desc' },
    });
    return {
      statusCode: 200,
      message: 'Data sources fetched successfully',
      type: 'SUCCESS' as const,
      data: items.map((item) => this.mapToResponse(item, userId)),
    };
  }

  /**
   * The workspace log's side of a share change: shared INTO the new
   * workspace, removed FROM the old one — each workspace's own trail. Returns
   * the writes so the caller puts them in the same transaction as the change.
   */
  private shareLogs(
    db: Pick<PrismaService, 'workspaceLog'>,
    userId: string,
    name: string,
    from: string | null,
    to: string | null,
  ) {
    if (from === to) return [];
    return [
      ...(from
        ? [
            logEntry(db, {
              workspaceId: from,
              userId,
              action: 'DATA_SOURCE_UNSHARED' as const,
              details: { subject: name },
            }),
          ]
        : []),
      ...(to
        ? [
            logEntry(db, {
              workspaceId: to,
              userId,
              action: 'DATA_SOURCE_SHARED' as const,
              details: { subject: name },
            }),
          ]
        : []),
    ];
  }

  /**
   * The bell: a source moved into or out of a workspace. After the write has
   * committed, best-effort; nothing when the workspace did not change.
   */
  private async recordShareChange(
    actorId: string,
    sourceName: string,
    from: string | null,
    to: string | null,
  ): Promise<void> {
    if (from === to) return;
    await recordActivityWith(this.prisma, async () => {
      const [fromNames, toNames] = await Promise.all([
        from ? activityNames(this.prisma, from, [actorId]) : null,
        to ? activityNames(this.prisma, to, [actorId]) : null,
      ]);
      return [
        ...(from && fromNames
          ? [
              {
                kind: ACTIVITY.DATA_SOURCE_UNSHARED,
                audience: 'WORKSPACE' as const,
                workspaceId: from,
                actorId,
                payload: {
                  workspaceName: fromNames.workspaceName,
                  actorName: fromNames.person(actorId),
                  sourceName,
                },
              },
            ]
          : []),
        ...(to && toNames
          ? [
              {
                kind: ACTIVITY.DATA_SOURCE_SHARED,
                audience: 'WORKSPACE' as const,
                workspaceId: to,
                actorId,
                payload: {
                  workspaceName: toNames.workspaceName,
                  actorName: toNames.person(actorId),
                  sourceName,
                },
              },
            ]
          : []),
      ];
    });
  }

  async createDataSourceService(
    userId: string,
    dto: CreateDataSourceDto,
    userRole?: string,
  ) {
    if (dto.workspaceId) {
      await this.assertWorkspaceMember(dto.workspaceId, userId, userRole);
    }
    const item = await this.prisma.$transaction(async (tx) => {
      const created = await tx.dataSource.create({
        data: {
          name: dto.name,
          type: dto.type,
          host: dto.host ?? '',
          username: dto.username ?? '',
          // Encrypt the user-supplied secret; never store it plaintext.
          secretCiphertext: encryptSecret(dto.password ?? ''),
          dbName: dto.dbName ?? '',
          config: this.toJsonInput(dto.config),
          status: 'connected',
          createdById: userId,
          workspaceId: dto.workspaceId ?? null,
        },
        include: { createdBy: { select: { firstName: true, lastName: true } } },
      });
      await Promise.all(
        this.shareLogs(tx, userId, created.name, null, created.workspaceId),
      );
      return created;
    });
    await this.recordShareChange(userId, item.name, null, item.workspaceId);
    return {
      statusCode: 201,
      message: 'Data source created successfully',
      type: 'SUCCESS' as const,
      data: this.mapToResponse(item, userId),
    };
  }

  async updateDataSourceService(
    userId: string,
    id: string,
    dto: UpdateDataSourceDto,
    userRole?: string,
  ) {
    const existing = await this.prisma.dataSource.findUnique({ where: { id } });
    if (!existing || existing.createdById !== userId) {
      throw new AppException({
        statusCode: 404,
        message: 'Data source not found',
        type: 'ERROR',
      });
    }
    if (dto.workspaceId) {
      await this.assertWorkspaceMember(dto.workspaceId, userId, userRole);
    }
    const item = await this.prisma.$transaction(async (tx) => {
      const next = await tx.dataSource.update({
        where: { id },
        data: {
          ...(dto.name !== undefined && { name: dto.name }),
          ...(dto.type !== undefined && { type: dto.type }),
          ...(dto.host !== undefined && { host: dto.host }),
          ...(dto.username !== undefined && { username: dto.username }),
          // Re-encrypt only when a new secret is provided; a blank/omitted
          // password leaves the stored ciphertext untouched.
          ...(dto.password !== undefined &&
            dto.password !== '' && {
              secretCiphertext: encryptSecret(dto.password),
            }),
          ...(dto.dbName !== undefined && { dbName: dto.dbName }),
          ...(dto.config !== undefined && {
            config: this.toJsonInput(dto.config),
          }),
          // null = stop sharing (private to the creator again).
          ...(dto.workspaceId !== undefined && {
            workspaceId: dto.workspaceId,
          }),
        },
        include: { createdBy: { select: { firstName: true, lastName: true } } },
      });
      await Promise.all(
        this.shareLogs(
          tx,
          userId,
          next.name,
          existing.workspaceId,
          next.workspaceId,
        ),
      );
      return next;
    });
    await this.recordShareChange(
      userId,
      item.name,
      existing.workspaceId,
      item.workspaceId,
    );
    return {
      statusCode: 200,
      message: 'Data source updated successfully',
      type: 'SUCCESS' as const,
      data: this.mapToResponse(item, userId),
    };
  }

  async deleteDataSourceService(userId: string, id: string) {
    const existing = await this.prisma.dataSource.findUnique({ where: { id } });
    if (!existing || existing.createdById !== userId) {
      throw new AppException({
        statusCode: 404,
        message: 'Data source not found',
        type: 'ERROR',
      });
    }
    await this.prisma.$transaction([
      this.prisma.dataSource.delete({ where: { id } }),
      ...this.shareLogs(
        this.prisma,
        userId,
        existing.name,
        existing.workspaceId,
        null,
      ),
    ]);
    await this.recordShareChange(
      userId,
      existing.name,
      existing.workspaceId,
      null,
    );
    return {
      statusCode: 200,
      message: 'Data source deleted successfully',
      type: 'SUCCESS' as const,
      data: null,
    };
  }
}
