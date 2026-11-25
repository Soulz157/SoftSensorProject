import { AppException } from '@softsensor/common';
import { ModelServingAuthorizedService } from './model-serving.authorized.service';
import * as pythonClient from '@/lib/python-preprocess-client';

jest.mock('@/lib/python-preprocess-client');
// PYTHON_TIMEOUT re-declared as a literal, matching the convention
// model-run-launch.authorized.service.spec.ts already uses — this service
// only forwards `.serving` as a bare number, so its exact value has no
// bearing on what these tests assert.
jest.mock('@/lib/python-client', () => ({
  PYTHON_TIMEOUT: { test: 15_000, metadata: 300_000, serving: 15_000 },
  postToPython: jest.fn(),
}));

const mockedPresignRunObject = pythonClient.presignRunObject as jest.Mock;
const mockedGetRunManifest = pythonClient.getRunManifest as jest.Mock;
const mockedReadFeatureSpec = pythonClient.readFeatureSpec as jest.Mock;

const VERSION = {
  id: 'version-1',
  modelId: 'model-1',
  version: 2,
  stage: 'PRODUCTION',
  algorithm: 'ols',
  modelObjectKey: 'drafts/d1/runs/r1/model.joblib',
  modelChecksum: 'sha-abc',
  goldObjectKey: 'ds1/artifacts/a1/data_gold.parquet',
  featureSpecKey: 'ds1/artifacts/a1/feature_spec.json',
  frameworkVersions: { sklearn: '1.5.2' },
  imageDigest: 'scgc/soft-sensor-trainer@sha256:deadbeef',
  sourceRun: {
    targetY: 'S204FBP.lab',
    manifestKey: 'drafts/d1/runs/r1/run_manifest.json',
  },
};

function makePrisma(
  overrides: { version?: Record<string, unknown> | null } = {},
) {
  const version = overrides.version === undefined ? VERSION : overrides.version;
  return {
    modelVersion: {
      findFirst: jest.fn().mockResolvedValue(version),
      findMany: jest.fn().mockResolvedValue(version ? [version] : []),
    },
  } as unknown as ConstructorParameters<
    typeof ModelServingAuthorizedService
  >[0];
}

beforeEach(() => {
  jest.clearAllMocks();
  mockedPresignRunObject.mockResolvedValue({
    data_url: 'https://minio/model.joblib?sig=1',
    sidecar_urls: {},
    checksum: 'sha-abc',
    row_count: null,
    expires_at: '2026-09-02T00:00:00Z',
  });
  mockedGetRunManifest.mockResolvedValue({
    framework_versions: { sklearn: '1.5.2' },
    model_sha256: 'sha-abc',
    feature_columns: ['AI001A2.PV', 'FI001.PV'],
  });
  mockedReadFeatureSpec.mockResolvedValue({
    source_key: VERSION.goldObjectKey,
    feature_spec_key: VERSION.featureSpecKey,
    spec: {
      target_y: 'S204FBP.lab',
      target_scaled: false,
      scaling: [],
      scalingParams: {
        'AI001A2.PV': { min: 0, max: 1 },
        'FI001.PV': { min: 0, max: 1 },
      },
      derived_from_target: [],
    },
  });
});

describe('ModelServingAuthorizedService.getDescriptorService', () => {
  it('throws 404 when the model has no PRODUCTION version', async () => {
    const prisma = makePrisma({ version: null });
    const service = new ModelServingAuthorizedService(prisma);
    await expect(service.getDescriptorService('model-1')).rejects.toThrow(
      AppException,
    );
  });

  it('throws 422 when the run manifest has no feature_columns', async () => {
    mockedGetRunManifest.mockResolvedValueOnce({
      framework_versions: null,
      model_sha256: null,
      feature_columns: null,
    });
    const prisma = makePrisma();
    const service = new ModelServingAuthorizedService(prisma);
    await expect(service.getDescriptorService('model-1')).rejects.toThrow(
      /feature_columns/,
    );
  });

  it('throws 422 when the resolved feature_spec_key does not match the pinned key', async () => {
    mockedReadFeatureSpec.mockResolvedValueOnce({
      source_key: VERSION.goldObjectKey,
      feature_spec_key: 'some/other/feature_spec.json',
      spec: { scaling: [], scalingParams: {} },
    });
    const prisma = makePrisma();
    const service = new ModelServingAuthorizedService(prisma);
    await expect(service.getDescriptorService('model-1')).rejects.toThrow(
      /mismatch/,
    );
  });

  it('resolves a full descriptor on the happy path', async () => {
    const prisma = makePrisma();
    const service = new ModelServingAuthorizedService(prisma);
    const result = await service.getDescriptorService('model-1');

    expect(result.data).toMatchObject({
      modelId: 'model-1',
      versionId: 'version-1',
      version: 2,
      algorithm: 'ols',
      targetY: 'S204FBP.lab',
      modelUrl: 'https://minio/model.joblib?sig=1',
      modelChecksum: 'sha-abc',
      featureColumns: ['AI001A2.PV', 'FI001.PV'],
      scalers: {},
      targetScaled: false,
      derivedFromTarget: [],
      frameworkVersions: { sklearn: '1.5.2' },
      imageDigest: 'scgc/soft-sensor-trainer@sha256:deadbeef',
    });
    expect(mockedPresignRunObject).toHaveBeenCalledWith({
      source_key: VERSION.modelObjectKey,
    });
    expect(mockedReadFeatureSpec).toHaveBeenCalledWith(VERSION.goldObjectKey);
  });

  // MODEL-SERVE-043. The pickle never stored a sequence model's history
  // length, so the descriptor resolves it from the version's hyperparameters.
  it('resolves sequenceLength for a sequence model and null otherwise', async () => {
    const ols = await new ModelServingAuthorizedService(
      makePrisma(),
    ).getDescriptorService('model-1');
    expect(ols.data.sequenceLength).toBeNull();

    const lstm = await new ModelServingAuthorizedService(
      makePrisma({
        version: {
          ...VERSION,
          algorithm: 'lstm',
          hyperparameters: { sequence_length: 12 },
        },
      }),
    ).getDescriptorService('model-1');
    expect(lstm.data.sequenceLength).toBe(12);

    const gruDefault = await new ModelServingAuthorizedService(
      makePrisma({
        version: { ...VERSION, algorithm: 'gru', hyperparameters: {} },
      }),
    ).getDescriptorService('model-1');
    expect(gruDefault.data.sequenceLength).toBe(24);
  });

  // MODEL-SERVE-002-T06. feature_spec.json nests per-kind fields under
  // `config`; max_replay_lookback (on the serving side) reads them at the
  // top level. If this flattening regresses, serving silently computes a
  // history depth of 0 and the refusal loses the half that tells a caller
  // how far back to go — so assert the flattened shape, not just presence.
  it('flattens the feature recipe into the shape max_replay_lookback reads', async () => {
    mockedReadFeatureSpec.mockResolvedValueOnce({
      source_key: VERSION.goldObjectKey,
      feature_spec_key: VERSION.featureSpecKey,
      spec: {
        scaling: [],
        scalingParams: {},
        derived_from_target: ['S204FBP.lab__lag3'],
        features: [
          {
            name: 'S204FBP.lab__lag3',
            kind: 'lag',
            config: { tag: 'S204FBP.lab', k: 3 },
          },
        ],
      },
    });
    const prisma = makePrisma();
    const service = new ModelServingAuthorizedService(prisma);
    const result = await service.getDescriptorService('model-1');

    expect(result.data.features).toEqual([
      { tag: 'S204FBP.lab', k: 3, kind: 'lag', name: 'S204FBP.lab__lag3' },
    ]);
  });

  it('reports an absent or unreadable recipe as an empty list, never a guess', async () => {
    mockedReadFeatureSpec.mockResolvedValueOnce({
      source_key: VERSION.goldObjectKey,
      feature_spec_key: VERSION.featureSpecKey,
      spec: { scaling: [], scalingParams: {} },
    });
    const prisma = makePrisma();
    const service = new ModelServingAuthorizedService(prisma);
    const result = await service.getDescriptorService('model-1');

    expect(result.data.features).toEqual([]);
  });
});

describe('ModelServingAuthorizedService.listProductionVersionsService', () => {
  it('lists every PRODUCTION version across models', async () => {
    const prisma = makePrisma();
    const service = new ModelServingAuthorizedService(prisma);
    const result = await service.listProductionVersionsService();
    expect(result.data).toEqual([
      // `algorithm` lets each serving instance skip, quietly, what it is not
      // built to serve (MODEL-IMPORT-004).
      {
        modelId: 'model-1',
        versionId: 'version-1',
        version: 2,
        algorithm: 'ols',
      },
    ]);
  });
});

// MODEL-IMPORT-004. An uploaded model's file URL is minted here, so this is
// where it is held back until an administrator has approved the file.
describe('getDescriptorService — an imported model', () => {
  const IMPORTED = {
    ...VERSION,
    algorithm: 'imported',
    hyperparameters: { importId: 'import-1' },
  };

  function serviceWith(
    approvedAt: Date | null | 'no-row',
    version: Record<string, unknown> = IMPORTED,
  ) {
    const findUnique = jest
      .fn()
      .mockResolvedValue(approvedAt === 'no-row' ? null : { approvedAt });
    const prisma = {
      ...(makePrisma({ version }) as object),
      modelImport: { findUnique },
    } as unknown as ConstructorParameters<
      typeof ModelServingAuthorizedService
    >[0];
    return { service: new ModelServingAuthorizedService(prisma), findUnique };
  }

  it('is refused, with no file URL minted, until the file is approved', async () => {
    const { service } = serviceWith(null);

    const refusal = (await service
      .getDescriptorService('model-1')
      .catch((e: unknown) => e)) as AppException;
    expect(refusal).toMatchObject({ statusCode: 403 });
    expect(refusal.message).toContain('has not been approved to run');
    expect(mockedPresignRunObject).not.toHaveBeenCalled();
  });

  it('is refused when its upload row is gone (fails closed)', async () => {
    const { service } = serviceWith('no-row');

    await expect(service.getDescriptorService('model-1')).rejects.toMatchObject(
      {
        statusCode: 403,
      },
    );
    expect(mockedPresignRunObject).not.toHaveBeenCalled();
  });

  it('is refused for a pinned version too (batch jobs and old versions)', async () => {
    const { service } = serviceWith(null);
    (
      service as unknown as {
        prisma: { modelVersion: Record<string, jest.Mock> };
      }
    ).prisma.modelVersion.findUnique = jest.fn().mockResolvedValue(IMPORTED);

    await expect(
      service.getDescriptorByVersionIdService('version-1'),
    ).rejects.toMatchObject({ statusCode: 403 });
    expect(mockedPresignRunObject).not.toHaveBeenCalled();
  });

  it('gets an ordinary descriptor once approved', async () => {
    const { service, findUnique } = serviceWith(
      new Date('2026-11-24T10:00:00Z'),
    );

    const res = await service.getDescriptorService('model-1');

    expect(findUnique).toHaveBeenCalledWith({
      where: { id: 'import-1' },
      select: { approvedAt: true },
    });
    expect(res.data).toMatchObject({
      algorithm: 'imported',
      featureColumns: ['AI001A2.PV', 'FI001.PV'],
      modelUrl: 'https://minio/model.joblib?sig=1',
    });
  });

  it('never asks about approval for a trained model', async () => {
    const { service, findUnique } = serviceWith(null, VERSION);

    await expect(
      service.getDescriptorService('model-1'),
    ).resolves.toBeDefined();
    expect(findUnique).not.toHaveBeenCalled();
  });
});
