/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access -- jest mocks are `any` by design */
import { verifyModelObject } from '@/lib/python-preprocess-client';
import { ModelVersionAuthorizedService } from './model-version.authorized.service';

/**
 * MODEL-IMPORT-005. An uploaded model cannot become PRODUCTION before an
 * administrator has approved its file. Without this the wizard blocked a deploy
 * but promoting from the model page still produced a PRODUCTION version that
 * serving could only refuse, one failed request at a time.
 *
 * `verifyModelObject` is the first thing `promote()` does AFTER the gate, so it
 * not being called is what proves the refusal came first.
 */

jest.mock('@/lib/python-preprocess-client', () => ({
  verifyModelObject: jest.fn(),
}));
const verify = verifyModelObject as jest.Mock;

const USER = { id: 'user-1', role: 'MEMBER' } as Auth.UserPayload;

function version(over: object = {}) {
  return {
    id: 'v-1',
    version: 1,
    stage: 'STAGING',
    algorithm: 'imported',
    hyperparameters: { importId: 'imp-1' },
    modelObjectKey: 'drafts/d/runs/r/model.joblib',
    modelChecksum: null,
    metrics: { r2: 0.9 },
    ...over,
  };
}

function build(
  v: object,
  upload: { approvedAt: Date | null } | null = { approvedAt: null },
  previous: object | null = null,
) {
  const prisma: any = {
    model: {
      findUnique: jest
        .fn()
        .mockResolvedValue({ id: 'm-1', workspaceId: 'w-1', name: 'Boiler' }),
    },
    workspace: { findFirst: jest.fn().mockResolvedValue({ id: 'w-1' }) },
    workspaceMember: { findFirst: jest.fn().mockResolvedValue(null) },
    modelVersion: {
      // promote reads the version; rollback reads the previous one.
      findFirst: jest.fn().mockResolvedValue(previous ?? v),
    },
    modelImport: { findUnique: jest.fn().mockResolvedValue(upload) },
  };
  // The object is reported missing so a promote that gets PAST the gate stops
  // at the next check, with a different error than the gate's.
  verify.mockResolvedValue({ exists: false });
  const svc = new ModelVersionAuthorizedService(
    prisma as never,
    { enqueueDiscrete: jest.fn() } as never,
  );
  return { svc, prisma };
}

beforeEach(() => jest.clearAllMocks());

describe('promoteVersionService — an uploaded model', () => {
  it('is refused until the file is approved, before anything else is checked', async () => {
    const { svc } = build(version());

    await expect(
      svc.promoteVersionService(USER, 'm-1', 1, {}),
    ).rejects.toMatchObject({ statusCode: 403 });
    expect(verify).not.toHaveBeenCalled();
  });

  it('names why, so the user knows to ask an administrator', async () => {
    const { svc } = build(version());

    await expect(svc.promoteVersionService(USER, 'm-1', 1, {})).rejects.toThrow(
      /has not been approved/,
    );
  });

  it('refuses when the version points at no upload at all (fails closed)', async () => {
    const { svc } = build(version({ hyperparameters: {} }));

    await expect(
      svc.promoteVersionService(USER, 'm-1', 1, {}),
    ).rejects.toMatchObject({ statusCode: 403 });
  });

  it('refuses when the upload row is gone', async () => {
    const { svc } = build(version(), null);

    await expect(
      svc.promoteVersionService(USER, 'm-1', 1, {}),
    ).rejects.toMatchObject({ statusCode: 403 });
  });

  it('gets past the gate once an administrator has approved the file', async () => {
    const { svc } = build(version(), { approvedAt: new Date() });

    const err = await svc
      .promoteVersionService(USER, 'm-1', 1, {})
      .catch((e: unknown) => e);

    expect(verify).toHaveBeenCalledTimes(1);
    expect((err as { statusCode?: number }).statusCode).not.toBe(403);
  });
});

describe('promoteVersionService — every other model', () => {
  it.each(['ols', 'ridge', 'random_forest', 'lstm'])(
    'does not look at uploads for a %s model',
    async (algorithm) => {
      const { svc, prisma } = build(
        version({ algorithm, hyperparameters: {} }),
      );

      await svc
        .promoteVersionService(USER, 'm-1', 1, {})
        .catch(() => undefined);

      expect(prisma.modelImport.findUnique).not.toHaveBeenCalled();
      expect(verify).toHaveBeenCalledTimes(1); // went straight on, as before
    },
  );
});

describe('rollbackService — an uploaded model', () => {
  it('cannot be brought back by rolling back to it after its approval was revoked', async () => {
    const archived = version({
      stage: 'ARCHIVED',
      archivedAt: new Date(),
      promotedAt: new Date(),
    });
    const { svc } = build(archived, { approvedAt: null }, archived);

    await expect(svc.rollbackService(USER, 'm-1', {})).rejects.toMatchObject({
      statusCode: 403,
    });
    expect(verify).not.toHaveBeenCalled();
  });
});
