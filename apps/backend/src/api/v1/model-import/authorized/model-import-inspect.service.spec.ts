/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-argument -- jest mocks are `any` by design */
import { createHash } from 'node:crypto';
import { UnauthorizedException } from '@nestjs/common';
import { presignModelImport } from '@/lib/python-preprocess-client';
import { ModelImportInspectTokenGuard } from '@/guards/model-import-inspect-token.guard';
import { ModelImportInspectService } from './model-import-inspect.service';

/**
 * MODEL-IMPORT-005. The inspect container has just run the uploader's code while
 * holding this token. So the token opens only this upload's three callbacks,
 * the report is held to a strict shape, and nothing it sends can touch the
 * upload's status, check result or approval.
 */

jest.mock('@/lib/python-preprocess-client', () => ({
  presignModelImport: jest.fn(),
}));
const presign = presignModelImport as jest.Mock;

const SHA = 'a'.repeat(64);
const hash = (t: string) => createHash('sha256').update(t).digest('hex');

function prismaWith(row: Record<string, unknown> | null) {
  return {
    modelImport: {
      findUnique: jest.fn().mockResolvedValue(row),
      findUniqueOrThrow: jest.fn().mockResolvedValue(row),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
  };
}

function ctx(importId: string | undefined, authorization?: string) {
  return {
    switchToHttp: () => ({
      getRequest: () => ({
        params: { importId },
        headers: { authorization },
      }),
    }),
  } as never;
}

describe('ModelImportInspectTokenGuard', () => {
  const LIVE = {
    inspectTokenHash: hash('tok'),
    inspectTokenExpiresAt: new Date(Date.now() + 60_000),
    inspectStatus: 'RUNNING',
  };

  it('lets the container for this upload in while the read is live', async () => {
    const guard = new ModelImportInspectTokenGuard(prismaWith(LIVE) as never);
    await expect(guard.canActivate(ctx('imp-1', 'Bearer tok'))).resolves.toBe(
      true,
    );
  });

  it.each([
    ['no token', ctx('imp-1')],
    ['no upload id', ctx(undefined, 'Bearer tok')],
    ['a wrong token', ctx('imp-1', 'Bearer other')],
  ])('refuses %s', async (_label, request) => {
    const guard = new ModelImportInspectTokenGuard(prismaWith(LIVE) as never);
    await expect(guard.canActivate(request)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  it.each([
    ['an expired token', { inspectTokenExpiresAt: new Date(0) }],
    ['a finished read', { inspectStatus: 'DONE' }],
    ['a failed read', { inspectStatus: 'FAILED' }],
    ['an upload never queued for one', { inspectTokenHash: null }],
  ])('refuses %s', async (_label, over) => {
    const guard = new ModelImportInspectTokenGuard(
      prismaWith({ ...LIVE, ...over }) as never,
    );
    await expect(
      guard.canActivate(ctx('imp-1', 'Bearer tok')),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });
});

describe('ModelImportInspectService', () => {
  const ROW = { modelDraftId: 'draft-1', checksum: SHA };

  function build(row: Record<string, unknown> | null = ROW) {
    const prisma = prismaWith(row);
    const dispatch = { enqueue: jest.fn().mockResolvedValue(true) };
    return {
      svc: new ModelImportInspectService(prisma as never, dispatch as never),
      prisma,
      dispatch,
    };
  }

  beforeEach(() => jest.clearAllMocks());

  it('queues the read in the inspect mode', async () => {
    const { svc, dispatch } = build();
    await svc.start('imp-1');
    expect(dispatch.enqueue).toHaveBeenCalledWith('inspect', 'imp-1');
  });

  it('hands the container only a presigned URL and the checksum', async () => {
    presign.mockResolvedValue({ data_url: 'https://store/x', checksum: SHA });
    const { svc } = build();

    await expect(svc.claimService('imp-1')).resolves.toEqual({
      modelUrl: 'https://store/x',
      modelChecksum: SHA,
    });
    expect(presign).toHaveBeenCalledWith({
      key_prefix: 'drafts/draft-1/imports/imp-1/',
    });
  });

  it('refuses to hand out bytes that are not the ones uploaded', async () => {
    presign.mockResolvedValue({ data_url: 'u', checksum: 'b'.repeat(64) });
    const { svc } = build();

    await expect(svc.claimService('imp-1')).rejects.toMatchObject({
      statusCode: 409,
    });
  });

  it('records the names and count, only on a live read, and kills the token', async () => {
    const { svc, prisma } = build();

    await svc.completeService('imp-1', {
      status: 'DONE',
      inputNames: ['FLOW_1', 'TEMP_2'],
      inputCount: 2,
    });

    const [[write]] = prisma.modelImport.updateMany.mock.calls;
    expect(write.where).toEqual({
      id: 'imp-1',
      inspectStatus: { in: ['PENDING', 'RUNNING'] },
    });
    expect(write.data).toMatchObject({
      inspectStatus: 'DONE',
      inspectInputNames: ['FLOW_1', 'TEMP_2'],
      inspectInputCount: 2,
      inspectError: null,
    });
    expect(write.data.inspectTokenExpiresAt).toEqual(new Date(0));
  });

  it('never moves the upload status, its check result or its approval', async () => {
    const { svc, prisma } = build();

    await svc.completeService('imp-1', {
      status: 'DONE',
      inputNames: null,
      inputCount: 3,
    });
    await svc.completeService('imp-1', {
      status: 'FAILED',
      failureReason: 'No module named xgboost.',
    });

    for (const [call] of prisma.modelImport.updateMany.mock.calls) {
      expect(
        Object.keys(call.data).every((k: string) => k.startsWith('inspect')),
      ).toBe(true);
    }
  });

  it('records a refusal in the words the trainer gave', async () => {
    const { svc, prisma } = build();

    await svc.completeService('imp-1', {
      status: 'FAILED',
      failureReason: 'This file was saved with scikit-learn 1.3.0.',
    });

    expect(prisma.modelImport.updateMany.mock.calls[0][0].data).toMatchObject({
      inspectStatus: 'FAILED',
      inspectError: 'This file was saved with scikit-learn 1.3.0.',
    });
  });

  it.each([
    [
      'a name that is not a string',
      { status: 'DONE', inputNames: [1], inputCount: 1 },
    ],
    ['a negative count', { status: 'DONE', inputNames: null, inputCount: -1 }],
    [
      'a fractional count',
      { status: 'DONE', inputNames: null, inputCount: 1.5 },
    ],
    [
      'too many names',
      {
        status: 'DONE',
        inputNames: Array.from({ length: 2001 }, (_, i) => `t${i}`),
        inputCount: 2001,
      },
    ],
    [
      'an over-long name',
      { status: 'DONE', inputNames: ['x'.repeat(257)], inputCount: 1 },
    ],
    [
      'an extra field',
      { status: 'DONE', inputNames: null, inputCount: 1, approvedAt: 'now' },
    ],
    ['an unknown status', { status: 'VALID' }],
    ['nothing at all', null],
  ])(
    'treats a report with %s as a failed read, never a partial one',
    async (_label, body) => {
      const { svc, prisma } = build();

      await expect(svc.completeService('imp-1', body)).rejects.toMatchObject({
        statusCode: 400,
      });
      const data = prisma.modelImport.updateMany.mock.calls[0][0].data;
      expect(data).toMatchObject({
        inspectStatus: 'FAILED',
        inspectError: 'The file could not be read.',
      });
      expect(data).not.toHaveProperty('inspectInputNames');
    },
  );

  it('logs what the container says without storing or returning it', () => {
    const { svc, prisma } = build();

    expect(
      svc.logService('imp-1', { level: 'warn', message: 'hello' }),
    ).toMatchObject({ statusCode: 200 });
    expect(prisma.modelImport.updateMany).not.toHaveBeenCalled();
  });
});
