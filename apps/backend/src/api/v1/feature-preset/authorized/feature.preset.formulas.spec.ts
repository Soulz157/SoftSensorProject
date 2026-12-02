/* eslint-disable @typescript-eslint/no-unsafe-member-access -- jest mocks are `any` by design */
import type { PrismaService } from '@softsensor/prisma';
import {
  FeaturePresetAuthorizedService,
  workbookKey,
} from './feature.preset.authorized.service';

jest.mock('@/lib/python-client', () => ({
  postMultipartToPython: jest.fn(),
  postToPython: jest.fn(),
  PYTHON_TIMEOUT: { metadata: 30_000 },
}));

/** MODEL-IMPORT-019. Saved calculated inputs for uploaded models. */
function make(member = true) {
  const prisma: Record<string, any> = {
    workspace: {
      findFirst: jest.fn().mockResolvedValue(member ? { id: 'ws-1' } : null),
    },
    importFormula: {
      findMany: jest.fn().mockResolvedValue([]),
      upsert: jest.fn((a: unknown) => a),
    },
  };
  prisma.$transaction = jest.fn((ops: unknown[]) => Promise.resolve(ops));
  const svc = new FeaturePresetAuthorizedService(
    prisma as unknown as PrismaService,
  );
  return { svc, prisma };
}

const USER = { id: 'u-1', role: 'USER' } as Auth.UserPayload;
const SPGR = {
  name: 'Spgr in feed Header#1',
  expr: '(S001Spgr60/60f.Lab*FI001.PV)/(FI003.PV+FI001.PV)',
  tags: ['S001Spgr60/60f.Lab', 'FI001.PV', 'FI003.PV'],
};

describe('saved formulas', () => {
  it('upserts by workspace and input name, recording who saved it', async () => {
    const { svc, prisma } = make();
    await svc.saveFormulas('ws-1', USER, { formulas: [SPGR] });
    expect(prisma.importFormula.upsert).toHaveBeenCalledWith({
      where: { workspaceId_name: { workspaceId: 'ws-1', name: SPGR.name } },
      create: { workspaceId: 'ws-1', ...SPGR, createdById: 'u-1' },
      update: { expr: SPGR.expr, tags: SPGR.tags },
    });
  });

  it('saves nothing when one formula would be refused on the upload page', async () => {
    const { svc, prisma } = make();
    await expect(
      svc.saveFormulas('ws-1', USER, {
        formulas: [SPGR, { name: 'X', expr: 'abs(A.PV)', tags: ['A.PV'] }],
      }),
    ).rejects.toMatchObject({ statusCode: 400 });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('refuses the same input name twice', async () => {
    const { svc } = make();
    await expect(
      svc.saveFormulas('ws-1', USER, { formulas: [SPGR, SPGR] }),
    ).rejects.toMatchObject({ statusCode: 400 });
  });

  it('is only for members of the workspace', async () => {
    const { svc, prisma } = make(false);
    await expect(svc.listFormulas('ws-1', USER)).rejects.toMatchObject({
      statusCode: 404,
    });
    expect(prisma.importFormula.findMany).not.toHaveBeenCalled();
  });
});

describe('workbooks (MODEL-IMPORT-019)', () => {
  it('returns the newest upload of each workbook, not only the newest upload', async () => {
    const { svc, prisma } = make();
    const imp = (id: string, fileName: string) => ({
      id,
      fileName,
      createdAt: new Date(),
      presets: [{ id: `p-${id}` }],
    });
    prisma.featurePresetImport = {
      // Newest first, as ordered by the query.
      findMany: jest
        .fn()
        .mockResolvedValue([
          imp('ut', 'ROC UT Soft Sensor - HOT format.xlsx'),
          imp('cold-2', 'ROC COLD Soft Sensor - HOT format.xlsx'),
          imp('hot-1', 'ROC Soft Sensor 2026-HOT (1).xlsx'),
          imp('cold-1', 'ROC COLD Soft Sensor - HOT format.xlsx'),
          imp('hot-0', 'ROC Soft Sensor 2026-HOT.xlsx'),
        ]),
    };
    const out = await svc.listWorkbooks('ws-1', USER);
    expect(out.data.map((w) => w.import.id)).toEqual(['ut', 'cold-2', 'hot-1']);
  });

  it('treats a re-download "(1)" as the same workbook', () => {
    expect(workbookKey('ROC Soft Sensor 2026-HOT (1).xlsx')).toBe(
      workbookKey('ROC Soft Sensor 2026-HOT.xlsx'),
    );
  });
});
