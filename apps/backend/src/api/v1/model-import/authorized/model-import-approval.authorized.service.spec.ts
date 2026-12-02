/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access -- jest mocks are `any` by design */
import { ModelImportApprovalAuthorizedService } from './model-import-approval.authorized.service';

/**
 * MODEL-IMPORT-004. Only a platform administrator may let an uploaded model run,
 * only a file that passed the sandbox check, and every decision is on the record
 * in the same transaction as the decision itself.
 */

const ADMIN = { id: 'admin-1', role: 'ADMIN' } as Auth.UserPayload;
const MEMBER = { id: 'user-1', role: 'MEMBER' } as Auth.UserPayload;

const ROW = {
  id: 'import-1',
  fileName: 'boiler.joblib',
  status: 'VALID',
  approvedAt: null as Date | null,
  modelDraft: { workspaceId: 'ws-1' },
};

function build(row: Record<string, unknown> | null = ROW, list: object[] = []) {
  const prisma: any = {
    modelImport: {
      findUnique: jest.fn().mockResolvedValue(row),
      findMany: jest.fn().mockResolvedValue(list),
      update: jest.fn().mockResolvedValue({}),
    },
    workspaceLog: { create: jest.fn().mockResolvedValue({}) },
    $transaction: jest.fn((ops: Promise<unknown>[]) => Promise.all(ops)),
  };
  return {
    svc: new ModelImportApprovalAuthorizedService(prisma as never),
    prisma,
  };
}

describe('approveService', () => {
  it('records who approved and when, and writes the trail in the same transaction', async () => {
    const { svc, prisma } = build();

    const res = await svc.approveService(ADMIN, 'import-1');

    expect(prisma.modelImport.update).toHaveBeenCalledWith({
      where: { id: 'import-1' },
      data: { approvedAt: expect.any(Date), approvedById: 'admin-1' },
    });
    expect(prisma.workspaceLog.create).toHaveBeenCalledWith({
      data: {
        workspaceId: 'ws-1',
        userId: 'admin-1',
        action: 'MODEL_IMPORT_APPROVED',
        details: { subject: 'boiler.joblib' },
      },
    });
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(res.data.approvedAt).toEqual(expect.any(String));
  });

  it('leaves a first approval standing and does not log it twice', async () => {
    const first = new Date('2026-11-24T09:00:00.000Z');
    const { svc, prisma } = build({ ...ROW, approvedAt: first });

    const res = await svc.approveService(ADMIN, 'import-1');

    expect(res.data.approvedAt).toBe(first.toISOString());
    expect(prisma.modelImport.update).not.toHaveBeenCalled();
    expect(prisma.workspaceLog.create).not.toHaveBeenCalled();
  });

  it.each(['UPLOADED', 'VALIDATING', 'INVALID'])(
    'refuses a file that is %s: nobody has seen it load',
    async (status) => {
      const { svc, prisma } = build({ ...ROW, status });
      await expect(svc.approveService(ADMIN, 'import-1')).rejects.toMatchObject(
        { statusCode: 409 },
      );
      expect(prisma.modelImport.update).not.toHaveBeenCalled();
    },
  );

  it('refuses anyone who is not a platform administrator, before reading anything', async () => {
    const { svc, prisma } = build();
    await expect(svc.approveService(MEMBER, 'import-1')).rejects.toMatchObject({
      statusCode: 403,
    });
    expect(prisma.modelImport.findUnique).not.toHaveBeenCalled();
  });

  it('answers 404 for a file that does not exist', async () => {
    const { svc } = build(null);
    await expect(svc.approveService(ADMIN, 'nope')).rejects.toMatchObject({
      statusCode: 404,
    });
  });
});

describe('revokeService', () => {
  it('clears the approval and logs the withdrawal in one transaction', async () => {
    const { svc, prisma } = build({ ...ROW, approvedAt: new Date() });

    await svc.revokeService(ADMIN, 'import-1');

    expect(prisma.modelImport.update).toHaveBeenCalledWith({
      where: { id: 'import-1' },
      data: { approvedAt: null, approvedById: null },
    });
    expect(prisma.workspaceLog.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ action: 'MODEL_IMPORT_REVOKED' }),
    });
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
  });

  it('refuses to withdraw what was never approved, and a non-administrator', async () => {
    const { svc, prisma } = build();
    await expect(svc.revokeService(ADMIN, 'import-1')).rejects.toMatchObject({
      statusCode: 409,
    });
    await expect(svc.revokeService(MEMBER, 'import-1')).rejects.toMatchObject({
      statusCode: 403,
    });
    expect(prisma.modelImport.update).not.toHaveBeenCalled();
  });
});

describe('listService', () => {
  const LISTED = {
    id: 'import-1',
    fileName: 'boiler.joblib',
    sizeBytes: BigInt(2048),
    checksum: 'a'.repeat(64),
    status: 'VALID',
    validation: { rowsScored: 200 },
    approvedAt: null,
    createdAt: new Date('2026-11-24T08:00:00.000Z'),
    createdBy: { firstName: 'Ada', lastName: 'Lovelace' },
    approvedBy: null,
    modelDraft: {
      id: 'draft-1',
      name: 'Boiler',
      workspace: { id: 'ws-1', name: 'Plant A' },
    },
  };

  it('defaults to files that passed the check and still wait for a decision', async () => {
    const { svc, prisma } = build(ROW, [LISTED]);

    const res = await svc.listService(ADMIN, 'pending');

    expect(prisma.modelImport.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { status: 'VALID', approvedAt: null },
        orderBy: { createdAt: 'desc' },
      }),
    );
    expect(res.data).toEqual([
      expect.objectContaining({
        id: 'import-1',
        sizeBytes: 2048,
        uploadedBy: 'Ada Lovelace',
        approvedBy: null,
        approvedAt: null,
        draft: {
          id: 'draft-1',
          name: 'Boiler',
          workspace: { id: 'ws-1', name: 'Plant A' },
        },
      }),
    ]);
  });

  it.each([
    ['approved', { approvedAt: { not: null } }],
    ['all', {}],
  ] as const)('filters %s', async (filter, where) => {
    const { svc, prisma } = build(ROW, []);
    await svc.listService(ADMIN, filter);
    expect(prisma.modelImport.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where }),
    );
  });

  it('is for administrators only', async () => {
    const { svc, prisma } = build();
    await expect(svc.listService(MEMBER, 'pending')).rejects.toMatchObject({
      statusCode: 403,
    });
    expect(prisma.modelImport.findMany).not.toHaveBeenCalled();
  });
});
