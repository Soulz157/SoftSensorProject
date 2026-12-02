/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-return, @typescript-eslint/no-unsafe-argument -- jest mocks are `any` by design */
import { existsSync } from 'node:fs';
import { Readable } from 'node:stream';
import type { FastifyRequest } from 'fastify';
import { postMultipartFileToPython, postToPython } from '@/lib/python-client';
import { ModelImportAuthorizedService } from './model-import.authorized.service';

/**
 * MODEL-IMPORT-003. An uploaded model file is stored as BYTES and never opened:
 * a pickle runs code when loaded, so this service only streams it to the
 * connector, records a row, and keeps nothing it cannot account for.
 */

jest.mock('@/lib/python-client', () => ({
  postMultipartFileToPython: jest.fn(),
  postToPython: jest.fn(),
  PYTHON_TIMEOUT: { csvUpload: 5000, metadata: 1000 },
}));

const mockUpload = postMultipartFileToPython as jest.Mock;
const mockPost = postToPython as jest.Mock;

const USER = { id: 'user-1', role: 'MEMBER' } as Auth.UserPayload;
const DRAFT_ID = 'draft-1';
const SHA = 'a'.repeat(64);

const DRAFT = {
  id: DRAFT_ID,
  name: 'Boiler efficiency',
  workspaceId: 'ws-1',
  status: 'ACTIVE',
};

/** A fake `@fastify/multipart` part: a real stream plus the flags we read. */
function part(
  bytes: Buffer,
  over: { filename?: string; truncated?: boolean } = {},
) {
  const file: any = Readable.from([bytes]);
  file.truncated = over.truncated ?? false;
  file.resume = jest.fn(file.resume.bind(file));
  return { filename: over.filename ?? 'pipeline.joblib', file };
}

function reqWith(p: ReturnType<typeof part> | null) {
  return { file: jest.fn().mockResolvedValue(p) } as unknown as FastifyRequest;
}

function build(
  over: {
    draft?: object | null;
    ownsWorkspace?: boolean;
    memberRole?: string | null;
    previous?: { id: string }[];
    createFails?: boolean;
    deleteFails?: boolean;
    latest?: object | null;
  } = {},
) {
  const created = {
    id: 'import-new',
    fileName: 'pipeline.joblib',
    sizeBytes: BigInt(11),
    checksum: SHA,
    status: 'UPLOADED',
    validation: null,
    createdAt: new Date('2026-11-24T10:00:00.000Z'),
  };
  const prisma: any = {
    modelDraft: {
      findFirst: jest
        .fn()
        .mockResolvedValue(over.draft === undefined ? DRAFT : over.draft),
    },
    workspace: {
      findFirst: jest
        .fn()
        .mockResolvedValue(over.ownsWorkspace ? { id: 'ws-1' } : null),
    },
    workspaceMember: {
      findFirst: jest
        .fn()
        .mockResolvedValue(over.memberRole ? { role: over.memberRole } : null),
    },
    modelImport: {
      findMany: jest.fn().mockResolvedValue(over.previous ?? []),
      findFirst: jest.fn().mockResolvedValue(over.latest ?? null),
      create: over.createFails
        ? jest.fn().mockRejectedValue(new Error('db down'))
        : jest.fn().mockResolvedValue(created),
      delete: over.deleteFails
        ? jest.fn().mockRejectedValue(new Error('fk'))
        : jest.fn().mockResolvedValue({}),
    },
    workspaceLog: { create: jest.fn().mockResolvedValue({}) },
    $transaction: jest.fn((ops: Promise<unknown>[]) => Promise.all(ops)),
    // Present only so a stray call would be visible: upload never makes a Model.
    model: { create: jest.fn() },
  };
  const inspection = { start: jest.fn().mockResolvedValue(undefined) };
  const svc = new ModelImportAuthorizedService(
    prisma as never,
    {} as never,
    {} as never,
    inspection as never,
  );
  return { svc, prisma, inspection };
}

let uploadedPath: string | undefined;

beforeEach(() => {
  uploadedPath = undefined;
  mockPost.mockReset().mockResolvedValue({ deleted: 1 });
  mockUpload.mockReset().mockImplementation((_path, parts) => {
    uploadedPath = parts.file.path;
    // The temp file must exist while the connector reads it.
    expect(existsSync(parts.file.path)).toBe(true);
    const prefix = parts.fields.key_prefix as string;
    return Promise.resolve({
      object_key: `${prefix}model.joblib`,
      size_bytes: 11,
      checksum: SHA,
      file_name: 'pipeline.joblib',
    });
  });
});

describe('ModelImportAuthorizedService.uploadModelService', () => {
  it('streams the file to the connector under a server-chosen key and records it', async () => {
    const { svc, prisma } = build({ ownsWorkspace: true });

    const res = await svc.uploadModelService(
      USER,
      DRAFT_ID,
      reqWith(part(Buffer.from('hello world'))),
    );

    const [path, parts] = mockUpload.mock.calls[0];
    expect(path).toBe('/v1/model-imports/upload');
    expect(parts.fields.key_prefix).toMatch(
      /^drafts\/draft-1\/imports\/[0-9a-f-]{36}\/$/,
    );
    const row = prisma.modelImport.create.mock.calls[0][0].data;
    expect(row).toMatchObject({
      modelDraftId: DRAFT_ID,
      fileName: 'pipeline.joblib',
      objectKey: `${parts.fields.key_prefix}model.joblib`,
      sizeBytes: BigInt(11),
      checksum: SHA,
      createdById: 'user-1',
    });
    expect(row.id).toBe(parts.fields.key_prefix.split('/')[3]);
    expect(res.data).toMatchObject({
      id: 'import-new',
      sizeBytes: 11,
      checksum: SHA,
      status: 'UPLOADED',
    });
    // Persistence boundary (CLAUDE.md §8): uploading never makes a Model.
    expect(prisma.model.create).not.toHaveBeenCalled();
  });

  it('creates the row waiting for its input read, and queues that read', async () => {
    const { svc, prisma, inspection } = build({ ownsWorkspace: true });

    await svc.uploadModelService(
      USER,
      DRAFT_ID,
      reqWith(part(Buffer.from('hello world'))),
    );

    expect(prisma.modelImport.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ inspectStatus: 'PENDING' }),
    });
    expect(inspection.start).toHaveBeenCalledWith('import-new');
  });

  it('still answers the upload when the inspection cannot be queued', async () => {
    const { svc, inspection } = build({ ownsWorkspace: true });
    inspection.start.mockRejectedValue(new Error('redis down'));

    await expect(
      svc.uploadModelService(
        USER,
        DRAFT_ID,
        reqWith(part(Buffer.from('hello world'))),
      ),
    ).resolves.toMatchObject({ statusCode: 201 });
  });

  it('writes who uploaded which file to the workspace log, with the row', async () => {
    const { svc, prisma } = build({ ownsWorkspace: true });

    await svc.uploadModelService(
      USER,
      DRAFT_ID,
      reqWith(part(Buffer.from('hello world'))),
    );

    expect(prisma.workspaceLog.create).toHaveBeenCalledWith({
      data: {
        workspaceId: 'ws-1',
        userId: 'user-1',
        action: 'MODEL_IMPORT_UPLOADED',
        details: { subject: 'pipeline.joblib' },
      },
    });
    // One transaction: neither exists without the other.
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
  });

  it('removes its temp file when the upload succeeds and when it fails', async () => {
    const ok = build({ ownsWorkspace: true });
    await ok.svc.uploadModelService(
      USER,
      DRAFT_ID,
      reqWith(part(Buffer.from('hello world'))),
    );
    expect(existsSync(uploadedPath as string)).toBe(false);

    mockUpload.mockRejectedValueOnce(new Error('connector down'));
    const bad = build({ ownsWorkspace: true });
    await expect(
      bad.svc.uploadModelService(
        USER,
        DRAFT_ID,
        reqWith(part(Buffer.from('hello world'))),
      ),
    ).rejects.toThrow('connector down');
    expect(bad.prisma.modelImport.create).not.toHaveBeenCalled();
  });

  it('replaces the previous upload only after the new row exists', async () => {
    const { svc, prisma } = build({
      ownsWorkspace: true,
      previous: [{ id: 'import-old' }],
    });

    await svc.uploadModelService(
      USER,
      DRAFT_ID,
      reqWith(part(Buffer.from('hello world'))),
    );

    expect(prisma.modelImport.delete).toHaveBeenCalledWith({
      where: { id: 'import-old' },
    });
    expect(mockPost).toHaveBeenCalledWith(
      '/v1/model-imports/delete',
      { key_prefix: 'drafts/draft-1/imports/import-old/' },
      1000,
    );
    expect(prisma.modelImport.create.mock.invocationCallOrder[0]).toBeLessThan(
      prisma.modelImport.delete.mock.invocationCallOrder[0] as number,
    );
  });

  it('still succeeds when removing the previous upload fails', async () => {
    const { svc } = build({
      ownsWorkspace: true,
      previous: [{ id: 'import-old' }],
      deleteFails: true,
    });
    await expect(
      svc.uploadModelService(
        USER,
        DRAFT_ID,
        reqWith(part(Buffer.from('hello world'))),
      ),
    ).resolves.toMatchObject({ statusCode: 201 });
  });

  it('removes the stored bytes and keeps the old upload if the row cannot be written', async () => {
    const { svc, prisma } = build({
      ownsWorkspace: true,
      previous: [{ id: 'import-old' }],
      createFails: true,
    });

    await expect(
      svc.uploadModelService(
        USER,
        DRAFT_ID,
        reqWith(part(Buffer.from('hello world'))),
      ),
    ).rejects.toThrow('db down');

    const dropped = mockPost.mock.calls.map((c) => c[1].key_prefix);
    expect(dropped).toHaveLength(1);
    expect(dropped[0]).toMatch(/^drafts\/draft-1\/imports\/[0-9a-f-]{36}\/$/);
    expect(dropped[0]).not.toContain('import-old');
    expect(prisma.modelImport.delete).not.toHaveBeenCalled();
  });

  it('refuses a viewer before reading a byte of the upload', async () => {
    const { svc } = build({ memberRole: 'VIEWER' });
    const req = reqWith(part(Buffer.from('x')));
    await expect(
      svc.uploadModelService(USER, DRAFT_ID, req),
    ).rejects.toMatchObject({ statusCode: 403 });
    expect(req.file).not.toHaveBeenCalled();
    expect(mockUpload).not.toHaveBeenCalled();
  });

  it.each([
    ['SAVED', 409],
    ['ABANDONED', 409],
  ])('refuses a %s draft', async (status, code) => {
    const { svc } = build({
      ownsWorkspace: true,
      draft: { ...DRAFT, status },
    });
    await expect(
      svc.uploadModelService(USER, DRAFT_ID, reqWith(part(Buffer.from('x')))),
    ).rejects.toMatchObject({ statusCode: code });
    expect(mockUpload).not.toHaveBeenCalled();
  });

  it('refuses a draft the caller cannot reach', async () => {
    const { svc } = build({ draft: null });
    await expect(
      svc.uploadModelService(USER, DRAFT_ID, reqWith(part(Buffer.from('x')))),
    ).rejects.toMatchObject({ statusCode: 404 });
  });

  it.each([
    'model.exe',
    'weights.onnx',
    'archive.zip',
    'noextension',
    'x.joblib.sh',
  ])('refuses %s and drains the stream', async (filename) => {
    const { svc } = build({ ownsWorkspace: true });
    const p = part(Buffer.from('x'), { filename });
    await expect(
      svc.uploadModelService(USER, DRAFT_ID, reqWith(p)),
    ).rejects.toMatchObject({ statusCode: 400 });
    expect(p.file.resume).toHaveBeenCalled();
    expect(mockUpload).not.toHaveBeenCalled();
  });

  it.each(['m.joblib', 'M.PKL', 'weights.pickle', 'a b.JobLib'])(
    'accepts %s',
    async (filename) => {
      const { svc } = build({ ownsWorkspace: true });
      await expect(
        svc.uploadModelService(
          USER,
          DRAFT_ID,
          reqWith(part(Buffer.from('hello world'), { filename })),
        ),
      ).resolves.toMatchObject({ statusCode: 201 });
    },
  );

  it('answers 413 for a file over the limit, without calling the connector', async () => {
    const { svc } = build({ ownsWorkspace: true });
    await expect(
      svc.uploadModelService(
        USER,
        DRAFT_ID,
        reqWith(part(Buffer.from('hello world'), { truncated: true })),
      ),
    ).rejects.toMatchObject({ statusCode: 413 });
    expect(mockUpload).not.toHaveBeenCalled();
  });

  it('refuses an empty file and a request with no file', async () => {
    const { svc } = build({ ownsWorkspace: true });
    await expect(
      svc.uploadModelService(USER, DRAFT_ID, reqWith(part(Buffer.alloc(0)))),
    ).rejects.toMatchObject({ statusCode: 400, message: /empty/ });
    await expect(
      svc.uploadModelService(USER, DRAFT_ID, reqWith(null)),
    ).rejects.toMatchObject({ statusCode: 400 });
    expect(mockUpload).not.toHaveBeenCalled();
  });

  it('refuses a connector that stored the file somewhere unexpected', async () => {
    mockUpload.mockResolvedValueOnce({
      object_key: 'somewhere/else/model.joblib',
      size_bytes: 11,
      checksum: SHA,
      file_name: 'pipeline.joblib',
    });
    const { svc, prisma } = build({ ownsWorkspace: true });
    await expect(
      svc.uploadModelService(
        USER,
        DRAFT_ID,
        reqWith(part(Buffer.from('hello world'))),
      ),
    ).rejects.toMatchObject({ statusCode: 502 });
    expect(prisma.modelImport.create).not.toHaveBeenCalled();
  });

  it('refuses a malformed connector answer rather than recording it', async () => {
    mockUpload.mockResolvedValueOnce({ object_key: 'x', checksum: 'not-hex' });
    const { svc, prisma } = build({ ownsWorkspace: true });
    await expect(
      svc.uploadModelService(
        USER,
        DRAFT_ID,
        reqWith(part(Buffer.from('hello world'))),
      ),
    ).rejects.toBeDefined();
    expect(prisma.modelImport.create).not.toHaveBeenCalled();
  });
});

describe('ModelImportAuthorizedService.getImportService', () => {
  it('shows any member of the workspace the current upload, newest first', async () => {
    const row = {
      id: 'import-1',
      fileName: 'm.pkl',
      sizeBytes: BigInt(2048),
      checksum: SHA,
      status: 'VALID',
      validation: { featureNames: ['a'] },
      approvedAt: new Date('2026-11-24T11:00:00.000Z'),
      createdAt: new Date('2026-11-24T10:00:00.000Z'),
    };
    const { svc, prisma } = build({ memberRole: 'VIEWER', latest: row });

    const res = await svc.getImportService(USER, DRAFT_ID);

    expect(prisma.modelImport.findFirst).toHaveBeenCalledWith({
      where: { modelDraftId: DRAFT_ID },
      orderBy: { createdAt: 'desc' },
    });
    expect(res.data).toEqual({
      id: 'import-1',
      fileName: 'm.pkl',
      sizeBytes: 2048,
      checksum: SHA,
      status: 'VALID',
      validation: { featureNames: ['a'] },
      approvedAt: '2026-11-24T11:00:00.000Z',
      inspection: null,
      createdAt: '2026-11-24T10:00:00.000Z',
    });
  });

  it('shows what the inspection read, and drops a stored value that is not a name list', async () => {
    const base = {
      id: 'import-3',
      fileName: 'm.pkl',
      sizeBytes: BigInt(1),
      checksum: SHA,
      status: 'UPLOADED',
      validation: null,
      approvedAt: null,
      createdAt: new Date('2026-11-24T10:00:00.000Z'),
    };
    const done = build({
      ownsWorkspace: true,
      latest: {
        ...base,
        inspectStatus: 'DONE',
        inspectInputNames: ['FLOW_1', 'TEMP_2'],
        inspectInputCount: 2,
        inspectError: null,
      },
    });
    await expect(
      done.svc.getImportService(USER, DRAFT_ID),
    ).resolves.toMatchObject({
      data: {
        inspection: {
          status: 'DONE',
          inputNames: ['FLOW_1', 'TEMP_2'],
          inputCount: 2,
          error: null,
        },
      },
    });

    const odd = build({
      ownsWorkspace: true,
      latest: { ...base, inspectStatus: 'DONE', inspectInputNames: [1, 2] },
    });
    await expect(
      odd.svc.getImportService(USER, DRAFT_ID),
    ).resolves.toMatchObject({ data: { inspection: { inputNames: null } } });
  });

  it('shows approvedAt as null until an administrator approves', async () => {
    const { svc } = build({
      ownsWorkspace: true,
      latest: {
        id: 'import-2',
        fileName: 'm.pkl',
        sizeBytes: BigInt(1),
        checksum: SHA,
        status: 'VALID',
        validation: null,
        approvedAt: null,
        createdAt: new Date('2026-11-24T10:00:00.000Z'),
      },
    });

    const res = await svc.getImportService(USER, DRAFT_ID);

    expect(res.data).toMatchObject({ approvedAt: null });
  });

  it('is null before anything is uploaded, and 404 for a draft the caller cannot reach', async () => {
    const none = build({ ownsWorkspace: true });
    await expect(
      none.svc.getImportService(USER, DRAFT_ID),
    ).resolves.toMatchObject({ data: null });

    const outsider = build({ draft: null });
    await expect(
      outsider.svc.getImportService(USER, DRAFT_ID),
    ).rejects.toMatchObject({ statusCode: 404 });
  });
});
