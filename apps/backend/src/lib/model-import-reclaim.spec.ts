/* eslint-disable @typescript-eslint/no-unsafe-assignment -- jest mocks are `any` by design */
import { postToPython } from '@/lib/python-client';
import { reclaimDraftImports } from './model-import-reclaim';

/**
 * MODEL-IMPORT-006-T05. What an abandoned draft's upload path leaves behind is
 * reclaimed: the uploaded file's objects, and the bytes of the raw dataset
 * built for that draft. Rows stay; nothing a kept model uses is touched.
 */

jest.mock('@/lib/python-client', () => ({
  postToPython: jest.fn().mockResolvedValue({ deleted: 1 }),
  PYTHON_TIMEOUT: { metadata: 2 },
}));
const post = postToPython as jest.Mock;

const IMPORT_CONFIG = { origin: 'model-import', modelDraftId: 'd1' };

function build(
  over: {
    uploads?: { id: string }[];
    datasets?: { id: string; pipelineConfig: unknown }[];
    artifacts?: { id: string; objectKey: string }[];
    models?: number;
    versions?: number;
  } = {},
) {
  return {
    modelImport: {
      findMany: jest
        .fn()
        .mockResolvedValue(over.uploads ?? [{ id: 'imp-1' }, { id: 'imp-2' }]),
    },
    dataset: {
      findMany: jest
        .fn()
        .mockResolvedValue(
          over.datasets ?? [{ id: 'ds-1', pipelineConfig: IMPORT_CONFIG }],
        ),
    },
    datasetArtifact: {
      findMany: jest.fn().mockResolvedValue(
        over.artifacts ?? [
          {
            id: 'a-bronze',
            objectKey: 'datasets/ds-1/artifacts/a-bronze/data_bronze.parquet',
          },
          {
            id: 'a-final',
            objectKey: 'datasets/ds-1/artifacts/a-final/data.parquet',
          },
        ],
      ),
      update: jest.fn().mockResolvedValue({}),
    },
    model: { count: jest.fn().mockResolvedValue(over.models ?? 0) },
    modelVersion: { count: jest.fn().mockResolvedValue(over.versions ?? 0) },
  };
}

beforeEach(() => jest.clearAllMocks());

describe('reclaimDraftImports', () => {
  it('deletes each uploaded file through the import-only route', async () => {
    const prisma = build();

    const res = await reclaimDraftImports(prisma as never, 'd1');

    expect(post).toHaveBeenCalledWith(
      '/v1/model-imports/delete',
      { key_prefix: 'drafts/d1/imports/imp-1/' },
      2,
    );
    expect(post).toHaveBeenCalledWith(
      '/v1/model-imports/delete',
      { key_prefix: 'drafts/d1/imports/imp-2/' },
      2,
    );
    expect(res.files).toBe(2);
    // The upload rows (and their approval history) are kept.
    expect(prisma.modelImport).not.toHaveProperty('delete');
  });

  it("reclaims the import dataset's bytes and stamps each artifact, keeping the rows", async () => {
    const prisma = build();

    const res = await reclaimDraftImports(prisma as never, 'd1');

    expect(prisma.dataset.findMany).toHaveBeenCalledWith({
      where: { pipelineConfig: { path: ['modelDraftId'], equals: 'd1' } },
      select: { id: true, pipelineConfig: true },
    });
    expect(prisma.datasetArtifact.findMany).toHaveBeenCalledWith({
      where: { datasetId: 'ds-1', objectReclaimedAt: null },
      select: { id: true, objectKey: true },
    });
    expect(post).toHaveBeenCalledWith(
      '/v1/preprocess/artifacts/reclaim',
      { object_key: 'datasets/ds-1/artifacts/a-final/data.parquet' },
      2,
    );
    expect(prisma.datasetArtifact.update).toHaveBeenCalledWith({
      where: { id: 'a-final' },
      data: { objectReclaimedAt: expect.any(Date) },
    });
    expect(res.artifacts).toBe(2);
  });

  it('never empties a dataset a Model or a version still points at', async () => {
    const prisma = build({ versions: 1 });

    const res = await reclaimDraftImports(prisma as never, 'd1');

    expect(prisma.datasetArtifact.findMany).not.toHaveBeenCalled();
    expect(res.artifacts).toBe(0);
  });

  it('only touches datasets built by the upload path', async () => {
    const prisma = build({
      datasets: [
        { id: 'ds-studio', pipelineConfig: { modelDraftId: 'd1' } },
        { id: 'ds-odd', pipelineConfig: null },
      ],
    });

    await reclaimDraftImports(prisma as never, 'd1');

    expect(prisma.datasetArtifact.findMany).not.toHaveBeenCalled();
  });

  it('stops at the first failure, so the sweeper retries the draft', async () => {
    post.mockRejectedValueOnce(new Error('connector down'));
    const prisma = build();

    await expect(reclaimDraftImports(prisma as never, 'd1')).rejects.toThrow(
      'connector down',
    );
    expect(prisma.datasetArtifact.update).not.toHaveBeenCalled();
  });

  it('is a no-op for a draft that never used the upload path', async () => {
    const prisma = build({ uploads: [], datasets: [] });

    await expect(reclaimDraftImports(prisma as never, 'd1')).resolves.toEqual({
      files: 0,
      artifacts: 0,
    });
    expect(post).not.toHaveBeenCalled();
  });
});
