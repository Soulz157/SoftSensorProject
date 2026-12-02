import { Injectable } from '@nestjs/common';
import { PrismaService } from '@softsensor/prisma';
import { AppException } from '@softsensor/common';
import { personName } from '@/lib/activity-events';
import { logEntry } from '@/lib/workspace-log';

const fail = (statusCode: number, message: string) =>
  new AppException({ statusCode, message, type: 'ERROR' });

export type ApprovalFilter = 'pending' | 'approved' | 'all';

/**
 * MODEL-IMPORT-004. Who may let an uploaded model file RUN.
 *
 * Platform administrators only (the controller is `@Roles('ADMIN')`; the check
 * is repeated here so the rule survives a new caller). The decision is
 * recorded twice, on purpose: on the upload itself (`approvedAt`,
 * `approvedById`), which is what the serving gate reads, and in the workspace
 * Activity log, which is the tamper-resistant history that survives a later
 * revocation. Both are written in ONE transaction, so an approval that took
 * effect always has its trail and one that failed never does.
 *
 * Only a file that PASSED the sandbox check can be approved: approving an
 * unchecked pickle would be approving something nobody has seen load.
 */
@Injectable()
export class ModelImportApprovalAuthorizedService {
  constructor(private readonly prisma: PrismaService) {}

  private assertAdmin(user: Auth.UserPayload) {
    if (user.role !== 'ADMIN') {
      throw fail(
        403,
        'Forbidden: only a platform administrator can approve an uploaded model.',
      );
    }
  }

  private async load(importId: string) {
    const row = await this.prisma.modelImport.findUnique({
      where: { id: importId },
      select: {
        id: true,
        fileName: true,
        status: true,
        approvedAt: true,
        modelDraft: { select: { workspaceId: true } },
      },
    });
    if (!row) throw fail(404, 'Uploaded model not found');
    return row;
  }

  /** Uploaded model files, newest first, for the administrator to review. */
  async listService(user: Auth.UserPayload, filter: ApprovalFilter) {
    this.assertAdmin(user);
    const rows = await this.prisma.modelImport.findMany({
      where: {
        // A file that has not passed the check is not yet a decision to make.
        ...(filter === 'pending'
          ? { status: 'VALID' as const, approvedAt: null }
          : filter === 'approved'
            ? { approvedAt: { not: null } }
            : {}),
      },
      orderBy: { createdAt: 'desc' },
      take: 200,
      select: {
        id: true,
        fileName: true,
        sizeBytes: true,
        checksum: true,
        status: true,
        validation: true,
        approvedAt: true,
        createdAt: true,
        createdBy: { select: { firstName: true, lastName: true } },
        approvedBy: { select: { firstName: true, lastName: true } },
        modelDraft: {
          select: {
            id: true,
            name: true,
            workspace: { select: { id: true, name: true } },
          },
        },
      },
    });
    return {
      statusCode: 200,
      message: 'Uploaded models fetched',
      type: 'SUCCESS' as const,
      data: rows.map((row) => ({
        id: row.id,
        fileName: row.fileName,
        sizeBytes: Number(row.sizeBytes),
        checksum: row.checksum,
        status: row.status,
        validation: row.validation ?? null,
        uploadedBy: personName(row.createdBy),
        uploadedAt: row.createdAt.toISOString(),
        approvedBy: row.approvedBy ? personName(row.approvedBy) : null,
        approvedAt: row.approvedAt?.toISOString() ?? null,
        draft: {
          id: row.modelDraft.id,
          name: row.modelDraft.name,
          workspace: row.modelDraft.workspace,
        },
      })),
    };
  }

  async approveService(user: Auth.UserPayload, importId: string) {
    this.assertAdmin(user);
    const row = await this.load(importId);
    if (row.approvedAt) {
      // Already approved: the first approval stands, and is not logged twice.
      return this.respond('Already approved', row.approvedAt);
    }
    if (row.status !== 'VALID') {
      throw fail(
        409,
        'Only a file that passed the sandbox check can be approved. Run the check first.',
      );
    }
    const approvedAt = new Date();
    await this.prisma.$transaction([
      this.prisma.modelImport.update({
        where: { id: importId },
        data: { approvedAt, approvedById: user.id },
      }),
      logEntry(this.prisma, {
        workspaceId: row.modelDraft.workspaceId,
        userId: user.id,
        action: 'MODEL_IMPORT_APPROVED',
        details: { subject: row.fileName },
      }),
    ]);
    return this.respond('Approved', approvedAt);
  }

  async revokeService(user: Auth.UserPayload, importId: string) {
    this.assertAdmin(user);
    const row = await this.load(importId);
    if (!row.approvedAt) {
      throw fail(409, 'This uploaded model is not approved.');
    }
    await this.prisma.$transaction([
      this.prisma.modelImport.update({
        where: { id: importId },
        data: { approvedAt: null, approvedById: null },
      }),
      logEntry(this.prisma, {
        workspaceId: row.modelDraft.workspaceId,
        userId: user.id,
        action: 'MODEL_IMPORT_REVOKED',
        details: { subject: row.fileName },
      }),
    ]);
    return this.respond('Approval withdrawn', null);
  }

  private respond(message: string, approvedAt: Date | null) {
    return {
      statusCode: 200,
      message,
      type: 'SUCCESS' as const,
      data: { approvedAt: approvedAt?.toISOString() ?? null },
    };
  }
}
