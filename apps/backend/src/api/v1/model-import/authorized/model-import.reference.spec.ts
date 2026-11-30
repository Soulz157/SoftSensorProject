/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-call -- jest mocks are `any` by design */
import { ModelImportAuthorizedService } from './model-import.authorized.service';
import {
  ImportReferenceSchema,
  type ReferenceFile,
} from './dto/model-import.authorized.dto';
import { writeIdentityFeatureSpec } from '@/lib/python-preprocess-client';
import {
  featureColumnName,
  referenceProblem,
  referenceRows,
} from '@/lib/model-import-reference';

jest.mock('@/lib/python-client', () => ({
  postToPython: jest.fn(),
  PYTHON_TIMEOUT: { metadata: 1000 },
}));
jest.mock('@/lib/python-preprocess-client', () => ({
  writeIdentityFeatureSpec: jest.fn(),
}));

/**
 * MODEL-IMPORT-007. The import dataset can come from the uploaded model's own
 * reference JSON instead of a fetch. Same dataset sequence, no Model row.
 */

const OWNER = { id: 'user-1', role: 'MEMBER' } as Auth.UserPayload;
const DRAFT = {
  id: 'abcdef12-0000-4000-8000-000000000000',
  name: 'Boiler efficiency',
  workspaceId: 'ws-1',
  status: 'ACTIVE',
  datasetId: null,
};
const SOURCE_ID = '00000000-0000-4000-8000-0000000000aa';

const LABELLED = Array.from({ length: 30 }, (_, i) => ({
  timestamp: new Date(Date.UTC(2026, 9, 1, i)).toISOString(),
  'FI101.PV': 12 + i,
  'TI205.PV': 300 + i,
  'U101FBP.lab': 4 + i / 10,
}));

function reference(over: Partial<ReferenceFile> = {}): ReferenceFile {
  return {
    schemaVersion: 1,
    target: 'U101FBP.lab',
    inputs: ['FI101.PV', 'TI205.PV'],
    metrics: { r2: 0.91, rmse: 0.42, mae: 0.31 },
    rows: [
      { ...LABELLED[0], ignored: 'x' },
      ...LABELLED.slice(1),
      {
        timestamp: '2026-10-03T09:00:00+07:00',
        'FI101.PV': 12.7,
        'TI205.PV': null,
        'U101FBP.lab': null,
      },
    ],
    ...over,
  };
}

function build() {
  (writeIdentityFeatureSpec as jest.Mock).mockResolvedValue({
    feature_spec_key: 'k',
    feature_hash: 'h',
  });
  const prisma: any = {
    modelDraft: {
      findFirst: jest.fn().mockResolvedValue(DRAFT),
      update: jest.fn().mockResolvedValue({}),
    },
    dataSource: { findFirst: jest.fn().mockResolvedValue({ id: SOURCE_ID }) },
    workspace: { findFirst: jest.fn().mockResolvedValue({ id: 'ws-1' }) },
    workspaceMember: { findFirst: jest.fn().mockResolvedValue(null) },
    datasetArtifact: {
      findUniqueOrThrow: jest.fn().mockResolvedValue({ objectKey: 'b' }),
      update: jest.fn().mockResolvedValue({}),
    },
    model: { create: jest.fn() },
  };
  const datasetDrafts: Record<string, jest.Mock> = {
    createDraftService: jest
      .fn()
      .mockResolvedValue({ data: { id: 'dsdraft-1' } }),
    materializeDraftArtifactService: jest.fn(),
    materializeDraftRowsArtifactService: jest
      .fn()
      .mockResolvedValue({ data: { id: 'bronze-1' } }),
    promoteDraftArtifactToFinalService: jest.fn().mockResolvedValue({
      data: { id: 'final-1', rowCount: 2, columnCount: 7, missingPct: 10 },
    }),
    saveDraftAsDatasetService: jest.fn().mockResolvedValue({
      data: { id: 'dataset-1', versionId: 'version-1' },
    }),
    abandonDraftService: jest.fn().mockResolvedValue({}),
  };
  const svc = new ModelImportAuthorizedService(
    prisma as never,
    datasetDrafts as never,
    {} as never,
    { start: jest.fn() } as never,
  );
  return { svc, prisma, datasetDrafts };
}

describe('ModelImportAuthorizedService.createImportReferenceService', () => {
  it('builds the import dataset from the file’s rows, never fetching', async () => {
    const { svc, prisma, datasetDrafts } = build();

    const res = await svc.createImportReferenceService(OWNER, DRAFT.id, {
      sourceId: SOURCE_ID,
      reference: reference(),
    });

    expect(
      datasetDrafts.materializeDraftArtifactService,
    ).not.toHaveBeenCalled();
    const [, dsDraft, body] =
      datasetDrafts.materializeDraftRowsArtifactService.mock.calls[0];
    expect(dsDraft).toBe('dsdraft-1');
    expect(body.sourceId).toBe(SOURCE_ID);
    expect(body.tags).toEqual(['FI101.PV', 'TI205.PV', 'U101FBP.lab']);
    // Only the keys the artifact is built from are forwarded.
    expect(body.rows[0]).not.toHaveProperty('ignored');

    const save = datasetDrafts.saveDraftAsDatasetService.mock.calls[0][2];
    expect(save.pipelineConfig).toMatchObject({
      origin: 'model-import',
      rawInput: true,
      featureTags: ['FI101.PV', 'TI205.PV'],
      targetTag: 'U101FBP.lab',
      inputOrigin: 'reference-file',
      referenceMetrics: { r2: 0.91, rmse: 0.42, mae: 0.31 },
      referenceRowCount: 31,
    });
    expect(prisma.modelDraft.update).toHaveBeenCalledWith({
      where: { id: DRAFT.id },
      data: { datasetId: 'dataset-1', targetY: 'U101FBP.lab' },
    });
    expect(res.data).toMatchObject({ datasetId: 'dataset-1', rowCount: 2 });
    expect(prisma.model.create).not.toHaveBeenCalled();
  });

  it('refuses an unusable file with a 422 before creating anything', async () => {
    const { svc, datasetDrafts } = build();
    await expect(
      svc.createImportReferenceService(OWNER, DRAFT.id, {
        sourceId: SOURCE_ID,
        reference: reference({ inputs: ['FI101.PV', 'U101FBP.lab'] }),
      }),
    ).rejects.toMatchObject({ statusCode: 422 });
    expect(datasetDrafts.createDraftService).not.toHaveBeenCalled();
  });
});

describe('referenceProblem', () => {
  it('accepts a complete file', () => {
    expect(referenceProblem(reference())).toBeNull();
  });

  it.each([
    [{ inputs: ['A', 'A'] }, 'more than once'],
    [{ inputs: ['A', 'U101FBP.lab'] }, 'also listed'],
    [{ inputs: ['timestamp'] }, 'time of each row'],
    [
      { rows: [{ 'FI101.PV': 1, 'TI205.PV': 1, 'U101FBP.lab': 1 }] },
      'ISO 8601',
    ],
    [
      {
        rows: [
          {
            timestamp: '2026-10-01T08:00:00Z',
            'FI101.PV': 1,
            'U101FBP.lab': 1,
          },
        ],
      },
      'TI205.PV',
    ],
    [
      {
        rows: [
          {
            timestamp: '2026-10-01T08:00:00Z',
            'FI101.PV': 1,
            'TI205.PV': 1,
            'U101FBP.lab': null,
          },
        ],
      },
      'at least 30',
    ],
  ])('names the problem %#', (over, expected) => {
    expect(
      referenceProblem(reference(over as Partial<ReferenceFile>)),
    ).toContain(expected);
  });

  it('refuses a time used twice', () => {
    expect(
      referenceProblem(reference({ rows: [...LABELLED, { ...LABELLED[0] }] })),
    ).toContain('repeat');
  });

  it('keeps only the timestamp, inputs and target of each row', () => {
    expect(referenceRows(reference())[30]).toEqual({
      timestamp: '2026-10-03T09:00:00+07:00',
      'FI101.PV': 12.7,
      'TI205.PV': null,
      'U101FBP.lab': null,
    });
  });
});

describe('ImportReferenceSchema', () => {
  it('accepts a file with no metrics (MODEL-IMPORT-012)', () => {
    const { metrics: _m, ...rest } = reference();
    void _m;
    expect(
      ImportReferenceSchema.safeParse({ sourceId: SOURCE_ID, reference: rest })
        .success,
    ).toBe(true);
  });

  it('requires schemaVersion 1 and, when metrics are given, the three core ones', () => {
    const ok = ImportReferenceSchema.safeParse({
      sourceId: SOURCE_ID,
      reference: reference(),
    });
    expect(ok.success).toBe(true);
    const noMae = ImportReferenceSchema.safeParse({
      sourceId: SOURCE_ID,
      reference: { ...reference(), metrics: { r2: 1, rmse: 0 } },
    });
    expect(noMae.success).toBe(false);
    const v2 = ImportReferenceSchema.safeParse({
      sourceId: SOURCE_ID,
      reference: { ...reference(), schemaVersion: 2 },
    });
    expect(v2.success).toBe(false);
  });

  it('keeps extra numeric metrics the trainer reported', () => {
    const parsed = ImportReferenceSchema.parse({
      sourceId: SOURCE_ID,
      reference: {
        ...reference(),
        metrics: { r2: 0.9, rmse: 1, mae: 1, mape: 3.2 },
      },
    });
    expect(parsed.reference.metrics?.mape).toBe(3.2);
  });
});

describe('a reference file for a new version (MODEL-IMPORT-008)', () => {
  function forModel(incumbent: object | null, scheduleSourceId: string | null) {
    const built = build();
    built.prisma.modelDraft.findFirst.mockResolvedValue({
      ...DRAFT,
      targetModelId: 'model-9',
    });
    built.prisma.modelVersion = {
      findFirst: jest.fn().mockResolvedValue(incumbent),
    };
    built.prisma.inferenceSchedule = {
      findUnique: jest
        .fn()
        .mockResolvedValue(
          scheduleSourceId ? { sourceId: scheduleSourceId } : null,
        ),
    };
    return built;
  }
  const TRAINED = {
    version: 2,
    algorithm: 'ridge',
    sourceRun: { featureColumns: ['FI101.PV_lag1'], targetY: 'U101FBP.lab' },
  };

  it('accepts raw tags for a model trained here, from its live source', async () => {
    const { svc, datasetDrafts } = forModel(TRAINED, SOURCE_ID);
    await svc.createImportReferenceService(OWNER, DRAFT.id, {
      sourceId: SOURCE_ID,
      reference: reference(),
    });
    expect(datasetDrafts.createDraftService).toHaveBeenCalled();
  });

  it('refuses at Step 1, before saving anything, when the lab tag differs', async () => {
    const { svc, datasetDrafts } = forModel(
      { ...TRAINED, sourceRun: { featureColumns: null, targetY: 'COD.lab' } },
      null,
    );
    await expect(
      svc.createImportReferenceService(OWNER, DRAFT.id, {
        sourceId: SOURCE_ID,
        reference: reference(),
      }),
    ).rejects.toMatchObject({ statusCode: 422 });
    expect(datasetDrafts.createDraftService).not.toHaveBeenCalled();
  });

  it("refuses a source other than the model's live schedule source", async () => {
    const { svc } = forModel(TRAINED, '00000000-0000-4000-8000-0000000000bb');
    await expect(
      svc.createImportReferenceService(OWNER, DRAFT.id, {
        sourceId: SOURCE_ID,
        reference: reference(),
      }),
    ).rejects.toThrow(/live schedule reads a different data source/);
  });
});

describe('an evaluation period instead of rows (MODEL-IMPORT-011)', () => {
  const PERIOD = {
    start: '2026-09-01T00:00:00+07:00',
    end: '2026-10-01T00:00:00+07:00',
  };
  const periodRef = (over: Partial<ReferenceFile> = {}): ReferenceFile => {
    const { rows: _rows, ...rest } = reference();
    void _rows;
    return { ...rest, evaluationPeriod: PERIOD, interval: '5m', ...over };
  };

  it('reads the file’s tags from PI over the period, never the inline rows path', async () => {
    const { svc, datasetDrafts } = build();
    datasetDrafts.materializeDraftArtifactService.mockResolvedValue({
      data: { id: 'bronze-1' },
    });

    await svc.createImportReferenceService(OWNER, DRAFT.id, {
      sourceId: SOURCE_ID,
      reference: periodRef(),
    });

    expect(
      datasetDrafts.materializeDraftRowsArtifactService,
    ).not.toHaveBeenCalled();
    const [, dsDraft, body] =
      datasetDrafts.materializeDraftArtifactService.mock.calls[0];
    expect(dsDraft).toBe('dsdraft-1');
    expect(body).toEqual({
      sourceId: SOURCE_ID,
      tags: ['FI101.PV', 'TI205.PV', 'U101FBP.lab'],
      startTime: '2026-08-31T17:00:00.000Z',
      endTime: '2026-09-30T17:00:00.000Z',
      summaryDuration: '5m',
    });
    const save = datasetDrafts.saveDraftAsDatasetService.mock.calls[0][2];
    expect(save.pipelineConfig).toMatchObject({
      inputOrigin: 'reference-file',
      referencePeriod: PERIOD,
      referenceInterval: '5m',
    });
  });

  it.each([
    [{ rows: [] as never }, 'not both'],
    [{ evaluationPeriod: undefined }, 'not neither'],
    [{ evaluationPeriod: { start: 'x', end: 'y' } }, 'ISO 8601'],
    [{ evaluationPeriod: { start: PERIOD.end, end: PERIOD.start } }, 'after'],
    [
      {
        evaluationPeriod: {
          start: '2026-01-01T00:00:00Z',
          end: '2099-01-01T00:00:00Z',
        },
      },
      'future',
    ],
    [
      {
        evaluationPeriod: {
          start: '2024-01-01T00:00:00Z',
          end: '2026-01-01T00:00:00Z',
        },
      },
      'limit is 366',
    ],
  ])('refuses %#', (over, expected) => {
    const ref = periodRef(over);
    if ('rows' in over) ref.rows = reference().rows;
    expect(referenceProblem(ref)).toContain(expected);
  });

  it('rejects a malformed interval at the schema', () => {
    const bad = ImportReferenceSchema.safeParse({
      sourceId: SOURCE_ID,
      reference: periodRef({ interval: 'five minutes' }),
    });
    expect(bad.success).toBe(false);
  });
});

describe('a model whose inputs are engineered features (MODEL-IMPORT-014)', () => {
  const FEATURES = [
    { kind: 'lag' as const, tag: 'FI101.PV', k: 24 },
    {
      kind: 'rolling' as const,
      tag: 'TI205.PV',
      window: 24,
      agg: 'mean' as const,
    },
    {
      kind: 'arith' as const,
      tags: ['FI101.PV', 'TI205.PV'],
      op: 'sub' as const,
    },
  ];
  const INPUTS = [
    'FI101.PV__lag24',
    'TI205.PV__roll24_mean',
    'FI101.PV__sub__TI205.PV',
  ];
  const featured = (over: Partial<ReferenceFile> = {}): ReferenceFile => {
    const { rows: _rows, ...rest } = reference();
    void _rows;
    return {
      ...rest,
      inputs: INPUTS,
      features: FEATURES,
      evaluationPeriod: {
        start: '2026-09-01T00:00:00+07:00',
        end: '2026-10-01T00:00:00+07:00',
      },
      interval: '1h',
      ...over,
    };
  };

  it('reads only the raw tags from PI, derives the features, and promotes that child', async () => {
    const { svc, datasetDrafts } = build();
    datasetDrafts.materializeDraftArtifactService.mockResolvedValue({
      data: { id: 'bronze-1' },
    });
    datasetDrafts.deriveDraftImportFeaturesService = jest
      .fn()
      .mockResolvedValue({ data: { id: 'silver-1' } });

    await svc.createImportReferenceService(OWNER, DRAFT.id, {
      sourceId: SOURCE_ID,
      reference: featured(),
    });

    const fetch =
      datasetDrafts.materializeDraftArtifactService.mock.calls[0][2];
    expect(fetch.tags).toEqual(['FI101.PV', 'TI205.PV', 'U101FBP.lab']);
    expect(fetch.summaryDuration).toBe('1h');
    const derive =
      datasetDrafts.deriveDraftImportFeaturesService.mock.calls[0][2];
    expect(derive).toMatchObject({
      bronzeId: 'bronze-1',
      inputs: INPUTS,
      targetY: 'U101FBP.lab',
    });
    expect(derive.features[0]).toEqual({ id: 'f1', ...FEATURES[0] });
    // The derived child is what becomes the FINAL, never the raw BRONZE.
    expect(
      datasetDrafts.promoteDraftArtifactToFinalService.mock.calls[0][2],
    ).toBe('silver-1');
    const save = datasetDrafts.saveDraftAsDatasetService.mock.calls[0][2];
    expect(save.pipelineConfig).toMatchObject({
      featureTags: INPUTS,
      // The lab tag too: the hourly fetch reads its held value, the
      // "Actual" line on Monitoring (MODEL-IMPORT-021).
      baseTags: ['FI101.PV', 'TI205.PV', 'U101FBP.lab'],
      sourceFetchConfigs: { [SOURCE_ID]: { intervalTime: '1h' } },
      referenceFeatures: FEATURES,
    });
  });

  it('records the live fetch config on a plain import too', async () => {
    const { svc, datasetDrafts } = build();
    await svc.createImportReferenceService(OWNER, DRAFT.id, {
      sourceId: SOURCE_ID,
      reference: reference(),
    });
    const save = datasetDrafts.saveDraftAsDatasetService.mock.calls[0][2];
    expect(save.pipelineConfig).toMatchObject({
      // The lab tag too: the hourly fetch reads its held value, the
      // "Actual" line on Monitoring (MODEL-IMPORT-021).
      baseTags: ['FI101.PV', 'TI205.PV', 'U101FBP.lab'],
      sourceFetchConfigs: { [SOURCE_ID]: { intervalTime: '1m' } },
    });
  });

  it.each([
    [
      { evaluationPeriod: undefined, rows: reference().rows },
      'needs "evaluationPeriod"',
    ],
    [
      { features: [{ kind: 'lag' as const, tag: 'FI101.PV' }] },
      'missing a field',
    ],
    [
      { features: [{ kind: 'lag' as const, tag: 'U101FBP.lab', k: 1 }] },
      'reads the target',
    ],
    [{ inputs: ['FI101.PV'] }, 'None of the features'],
  ])('refuses %#', (over, expected) => {
    expect(
      referenceProblem(featured(over as Partial<ReferenceFile>)),
    ).toContain(expected);
  });

  it('names columns the platform way', () => {
    expect(FEATURES.map((f) => featureColumnName(f))).toEqual(INPUTS);
  });
});

describe('range control per input tag (MODEL-IMPORT-016)', () => {
  it('passes the stated ranges to the spec writer', async () => {
    const { svc } = build();
    const ranges = { 'FI101.PV': { min: 0, max: 50 } };
    await svc.createImportReferenceService(OWNER, DRAFT.id, {
      sourceId: SOURCE_ID,
      reference: { ...reference(), ranges },
    });
    expect(writeIdentityFeatureSpec).toHaveBeenCalledWith(
      expect.objectContaining({ ranges }),
    );
  });

  it.each([
    [{ 'U101FBP.lab': { min: 0, max: 1 } }, 'names the target'],
    [{ 'XX.PV': { min: 0, max: 1 } }, 'neither an input nor a base tag'],
    [{ 'FI101.PV': { min: 5, max: 5 } }, 'max must be greater'],
  ])('refuses %#', (ranges, expected) => {
    expect(referenceProblem({ ...reference(), ranges })).toContain(expected);
  });
});
