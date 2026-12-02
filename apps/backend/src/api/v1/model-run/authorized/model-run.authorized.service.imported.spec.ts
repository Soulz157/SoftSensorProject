/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-return -- jest mocks are `any` by design */
import { BadRequestException } from '@nestjs/common';
import * as pythonClient from '@/lib/python-preprocess-client';
import { RESIDUAL_SD_METRIC_KEY } from '@/lib/model-version-residual-sd';
import { ModelRunAuthorizedService } from './model-run.authorized.service';

/**
 * MODEL-IMPORT-004. An imported run is an ordinary run to the claim/complete
 * plumbing — with three differences this file pins: the container is handed the
 * uploaded file (verified against the checksum recorded at upload), the
 * platform's holdout replay is skipped, and the upload's status follows the
 * check. A trained run must be untouched by all three.
 */

jest.mock('@/lib/python-preprocess-client');

const presignArtifact = pythonClient.presignArtifact as jest.Mock;
const presignModelImport = pythonClient.presignModelImport as jest.Mock;
const runPredictions = pythonClient.runPredictions as jest.Mock;

const SHA = 'a'.repeat(64);

const RUN = {
  id: 'run-1',
  modelId: null as string | null,
  modelDraftId: 'draft-1' as string | null,
  candidateJobId: null,
  datasetId: 'ds-1',
  goldArtifactId: 'gold-1',
  goldObjectKey: 'ds-1/artifacts/gold-1/data_bronze.parquet',
  artifactChecksum: 'gold-checksum',
  featureSpecKey: 'ds-1/artifacts/gold-1/feature_spec.json',
  targetY: 'U101FBP.lab',
  algorithm: 'imported',
  hyperparameters: { importId: 'import-1' } as unknown,
  seed: 42,
  splitSpec: { method: 'chronological', ratio: 0.5 },
  imageDigest: 'sha256:abc',
  featureColumns: ['FI101.PV', 'TI205.PV'],
};

const IMPORT_ROW = { id: 'import-1', modelDraftId: 'draft-1', checksum: SHA };

function build(
  over: {
    run?: Record<string, unknown>;
    importRow?: object | null;
    updated?: Record<string, unknown>;
    syncFails?: boolean;
  } = {},
) {
  const run = { ...RUN, ...over.run };
  const prisma: any = {
    modelTrainingRun: {
      findUnique: jest.fn().mockResolvedValue(run),
      update: jest.fn().mockImplementation(({ data }) =>
        Promise.resolve({
          ...run,
          ...data,
          ...over.updated,
        }),
      ),
    },
    modelTrainingRunLog: { create: jest.fn().mockResolvedValue({}) },
    modelDraft: { update: jest.fn().mockResolvedValue({}) },
    modelImport: {
      findFirst: jest
        .fn()
        .mockResolvedValue(
          over.importRow === undefined ? IMPORT_ROW : over.importRow,
        ),
      update: over.syncFails
        ? jest.fn().mockRejectedValue(new Error('db down'))
        : jest.fn().mockResolvedValue({}),
    },
    datasetArtifact: {
      findUnique: jest.fn().mockResolvedValue({ runId: 'wizard-run-1' }),
      findFirst: jest.fn().mockResolvedValue(null),
    },
    $transaction: jest.fn((ops: unknown[]) => Promise.all(ops)),
  };
  const service = new ModelRunAuthorizedService(prisma as never, {} as never);
  return { service, prisma };
}

beforeEach(() => {
  jest.resetAllMocks();
  presignArtifact.mockResolvedValue({
    data_url: 'https://store.example/data',
    sidecar_urls: { 'feature_spec.json': 'https://store.example/spec' },
    checksum: 'gold-checksum',
    row_count: 400,
    bucket: 'datasets',
  });
  presignModelImport.mockResolvedValue({
    data_url: 'https://store.example/model.joblib?sig=x',
    checksum: SHA,
  });
});

describe('claim() for an imported run', () => {
  it('hands the container the uploaded file, pinned to the run’s own draft', async () => {
    const { service, prisma } = build();

    const claim = await service.claim('run-1');

    expect(claim).toMatchObject({
      algorithm: 'imported',
      importModelUrl: 'https://store.example/model.joblib?sig=x',
      importModelChecksum: SHA,
      featureColumns: ['FI101.PV', 'TI205.PV'],
    });
    // The id comes from the RUN row, and the lookup is pinned to its draft:
    // a run can never name another draft's upload.
    expect(prisma.modelImport.findFirst).toHaveBeenCalledWith({
      where: { id: 'import-1', modelDraftId: 'draft-1' },
    });
    expect(presignModelImport).toHaveBeenCalledWith({
      key_prefix: 'drafts/draft-1/imports/import-1/',
    });
  });

  it('skips the platform’s holdout replay: a model that takes raw values is never scaled', async () => {
    const { service, prisma } = build();

    const claim = await service.claim('run-1');

    expect(prisma.datasetArtifact.findFirst).not.toHaveBeenCalled();
    expect(claim).not.toHaveProperty('holdoutDataUrl');
  });

  it('fails the run, before any container opens it, when the stored bytes changed', async () => {
    presignModelImport.mockResolvedValue({
      data_url: 'https://store.example/model.joblib?sig=x',
      checksum: 'b'.repeat(64),
    });
    const { service, prisma } = build();

    await expect(service.claim('run-1')).rejects.toBeInstanceOf(
      BadRequestException,
    );

    expect(prisma.modelTrainingRun.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'run-1' },
        data: expect.objectContaining({
          status: 'FAILED',
          failureReason: expect.stringContaining('no longer matches'),
        }),
      }),
    );
  });

  it.each([
    ['the upload was deleted', { importRow: null }],
    ['the run names no upload', { run: { hyperparameters: {} } }],
  ])('fails the run when %s', async (_why, over) => {
    const { service, prisma } = build(over);

    await expect(service.claim('run-1')).rejects.toBeInstanceOf(
      BadRequestException,
    );

    expect(prisma.modelTrainingRun.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: 'FAILED' }),
      }),
    );
    expect(presignModelImport).not.toHaveBeenCalled();
  });

  it('leaves a trained run untouched: no upload fields, no import lookup', async () => {
    const { service, prisma } = build({
      run: { algorithm: 'ridge', hyperparameters: {} },
    });

    const claim = await service.claim('run-1');

    expect(claim).not.toHaveProperty('importModelUrl');
    expect(prisma.modelImport.findFirst).not.toHaveBeenCalled();
    expect(presignModelImport).not.toHaveBeenCalled();
  });
});

describe('complete() for an imported run', () => {
  const UPLOADED = [
    'model.joblib',
    'metrics.json',
    'run_manifest.json',
    'predictions.parquet',
  ];

  it('marks the upload VALID with what was scored', async () => {
    const { service, prisma } = build({
      updated: {
        status: 'SUCCEEDED',
        metrics: { test_rows: 200, model_class: 'Pipeline', r2: 0.99 },
      },
    });

    await service.complete('run-1', {
      status: 'SUCCEEDED',
      metrics: { test_rows: 200, model_class: 'Pipeline', r2: 0.99 },
      uploaded: UPLOADED,
    } as never);

    expect(prisma.modelImport.update).toHaveBeenCalledWith({
      where: { id: 'import-1' },
      data: {
        status: 'VALID',
        validation: { runId: 'run-1', rowsScored: 200, modelClass: 'Pipeline' },
      },
    });
  });

  it('marks the upload INVALID with the reason the sandbox gave', async () => {
    const reason = 'The model was saved with scikit-learn 1.3.0 …';
    const { service, prisma } = build({
      updated: { status: 'FAILED', failureReason: reason },
    });

    await service.complete('run-1', {
      status: 'FAILED',
      failureReason: reason,
    } as never);

    expect(prisma.modelImport.update).toHaveBeenCalledWith({
      where: { id: 'import-1' },
      data: { status: 'INVALID', validation: { runId: 'run-1', reason } },
    });
  });

  it('returns a cancelled check to UPLOADED', async () => {
    const { service, prisma } = build({ updated: { status: 'CANCELED' } });

    await service.complete('run-1', { status: 'CANCELED' } as never);

    expect(prisma.modelImport.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'import-1' },
        data: expect.objectContaining({ status: 'UPLOADED' }),
      }),
    );
  });

  it('records the baseline residual SD from the run’s own predictions, like any run', async () => {
    runPredictions.mockResolvedValue({ residual_sd: 0.42 });
    const { service, prisma } = build({
      updated: {
        status: 'SUCCEEDED',
        metrics: { test_rows: 200, r2: 0.99 },
        predictionsKey: 'drafts/draft-1/runs/run-1/predictions.parquet',
        manifestKey: 'drafts/draft-1/runs/run-1/run_manifest.json',
      },
    });

    await service.complete('run-1', {
      status: 'SUCCEEDED',
      metrics: { test_rows: 200, r2: 0.99 },
      uploaded: UPLOADED,
    } as never);

    const writes = prisma.modelTrainingRun.update.mock.calls.map(
      (c: any[]) => c[0].data.metrics,
    );
    expect(
      writes.some((m: any) => m && m[RESIDUAL_SD_METRIC_KEY] === 0.42),
    ).toBe(true);
  });

  it('never fails the container’s completion because the status could not be written', async () => {
    const { service } = build({
      syncFails: true,
      updated: { status: 'SUCCEEDED', metrics: { test_rows: 10 } },
    });

    await expect(
      service.complete('run-1', {
        status: 'SUCCEEDED',
        metrics: { test_rows: 10 },
        uploaded: UPLOADED,
      } as never),
    ).resolves.toBeDefined();
  });

  it('leaves a trained run alone: no upload to update', async () => {
    const { service, prisma } = build({
      run: { algorithm: 'ridge', hyperparameters: {} },
      updated: { status: 'SUCCEEDED', metrics: { r2: 0.9 } },
    });

    await service.complete('run-1', {
      status: 'SUCCEEDED',
      metrics: { r2: 0.9 },
      uploaded: UPLOADED,
    } as never);

    expect(prisma.modelImport.findFirst).not.toHaveBeenCalled();
    expect(prisma.modelImport.update).not.toHaveBeenCalled();
  });
});
