/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access -- jest mocks are `any` by design */
import { ModelImportAuthorizedService } from './model-import.authorized.service';
import { ImportDatasetDto } from './dto/model-import.authorized.dto';
import { postToPython } from '@/lib/python-client';
import { writeIdentityFeatureSpec } from '@/lib/python-preprocess-client';

jest.mock('@/lib/python-client', () => ({
  postToPython: jest.fn(),
  PYTHON_TIMEOUT: { metadata: 1000 },
}));
jest.mock('@/lib/python-preprocess-client', () => ({
  writeIdentityFeatureSpec: jest.fn(),
}));

const mockPost = postToPython as jest.Mock;
const mockSpec = writeIdentityFeatureSpec as jest.Mock;

beforeEach(() => {
  mockPost.mockReset().mockResolvedValue({ prefix: 'p/', deleted: 3 });
  mockSpec.mockReset().mockResolvedValue({
    feature_spec_key: 'drafts/dd/artifacts/b/feature_spec.json',
    feature_hash: 'h',
  });
});

/**
 * MODEL-IMPORT-002. The raw dataset an imported model is scored on is built
 * by composing the dataset wizard's own server steps, never a second storage
 * path, and it must never create a Model row.
 */

const OWNER: Auth.UserPayload = {
  id: 'user-1',
  role: 'MEMBER',
} as Auth.UserPayload;

const DRAFT = {
  id: 'abcdef12-0000-4000-8000-000000000000',
  name: 'Boiler efficiency',
  workspaceId: 'ws-1',
  status: 'ACTIVE',
};

const DTO = {
  sourceId: '00000000-0000-4000-8000-0000000000aa',
  featureTags: ['FI101.PV', 'TI205.PV'],
  targetTag: 'U101FBP.lab',
  startTime: '2026-01-01T00:00:00Z',
  endTime: '2026-02-01T00:00:00Z',
} as ImportDatasetDto;

function build(
  over: {
    draft?: object | null;
    source?: object | null;
    ownsWorkspace?: boolean;
    memberRole?: string | null;
    materialize?: jest.Mock;
    /** The dataset the draft pointed at before this call. */
    previousDatasetId?: string | null;
    previous?: object | null;
    references?: { models?: number; versions?: number; runs?: number };
    deleteFails?: boolean;
  } = {},
) {
  const prisma: any = {
    modelDraft: {
      findFirst: jest
        .fn()
        .mockResolvedValue(
          over.draft === undefined
            ? { ...DRAFT, datasetId: over.previousDatasetId ?? null }
            : over.draft,
        ),
      update: jest.fn().mockResolvedValue({}),
    },
    dataSource: {
      findFirst: jest
        .fn()
        .mockResolvedValue(
          over.source === undefined ? { id: DTO.sourceId } : over.source,
        ),
    },
    workspace: {
      findFirst: jest
        .fn()
        .mockResolvedValue(over.ownsWorkspace ? { id: 'ws-1' } : null),
    },
    workspaceMember: {
      findFirst: jest
        .fn()
        .mockResolvedValue(
          over.memberRole === undefined || over.memberRole === null
            ? null
            : { role: over.memberRole },
        ),
    },
    datasetArtifact: {
      findUniqueOrThrow: jest.fn().mockResolvedValue({
        objectKey: 'drafts/dd/artifacts/b/data_bronze.parquet',
      }),
      update: jest.fn().mockResolvedValue({}),
      findMany: jest
        .fn()
        .mockResolvedValue([
          { objectKey: 'old/artifacts/f/data_bronze.parquet' },
          { objectKey: 'old/artifacts/b/data_bronze.parquet' },
        ]),
    },
    dataset: {
      findFirst: jest.fn().mockResolvedValue(
        over.previous === undefined
          ? {
              id: 'old-dataset',
              pipelineConfig: {
                origin: 'model-import',
                modelDraftId: DRAFT.id,
              },
            }
          : over.previous,
      ),
      delete: over.deleteFails
        ? jest.fn().mockRejectedValue(new Error('fk'))
        : jest.fn().mockResolvedValue({}),
    },
    modelVersion: {
      count: jest.fn().mockResolvedValue(over.references?.versions ?? 0),
    },
    modelTrainingRun: {
      count: jest.fn().mockResolvedValue(over.references?.runs ?? 0),
    },
    // `create` is present only so a stray call would be visible: import never
    // makes a Model.
    model: {
      create: jest.fn(),
      count: jest.fn().mockResolvedValue(over.references?.models ?? 0),
    },
  };
  const datasetDrafts: Record<string, jest.Mock> = {
    createDraftService: jest
      .fn()
      .mockResolvedValue({ data: { id: 'dsdraft-1' } }),
    materializeDraftArtifactService:
      over.materialize ??
      jest.fn().mockResolvedValue({ data: { id: 'bronze-1' } }),
    promoteDraftArtifactToFinalService: jest.fn().mockResolvedValue({
      data: { id: 'final-1', rowCount: 4000, columnCount: 6, missingPct: 1.5 },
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
    { start: jest.fn().mockResolvedValue(undefined) } as never,
  );
  return { svc, prisma, datasetDrafts };
}

describe('ModelImportAuthorizedService.createImportDatasetService', () => {
  it('composes the wizard steps in order with features then target, raw, and links the draft', async () => {
    const { svc, prisma, datasetDrafts } = build({ ownsWorkspace: true });

    const res = await svc.createImportDatasetService(OWNER, DRAFT.id, DTO);

    expect(datasetDrafts.createDraftService).toHaveBeenCalledWith(
      OWNER,
      expect.objectContaining({
        workspaceId: 'ws-1',
        sourceIds: [DTO.sourceId],
      }),
    );
    const materialize =
      datasetDrafts.materializeDraftArtifactService.mock.calls[0];
    expect(materialize[1]).toBe('dsdraft-1');
    expect(materialize[2].tags).toEqual([
      'FI101.PV',
      'TI205.PV',
      'U101FBP.lab',
    ]);
    // BRONZE straight to FINAL — no clean, features or scaling job in between.
    expect(
      datasetDrafts.promoteDraftArtifactToFinalService,
    ).toHaveBeenCalledWith(OWNER, 'dsdraft-1', 'bronze-1', {});
    const save = datasetDrafts.saveDraftAsDatasetService.mock.calls[0][2];
    expect(save.pipelineConfig).toMatchObject({
      origin: 'model-import',
      rawInput: true,
      targetTag: 'U101FBP.lab',
    });
    expect(prisma.modelDraft.update).toHaveBeenCalledWith({
      where: { id: DRAFT.id },
      data: { datasetId: 'dataset-1', targetY: 'U101FBP.lab' },
    });
    expect(res.data).toMatchObject({
      datasetId: 'dataset-1',
      finalArtifactId: 'final-1',
      rowCount: 4000,
      targetTag: 'U101FBP.lab',
    });
    // Persistence boundary (CLAUDE.md §8): importing data never makes a Model.
    expect(prisma.model.create).not.toHaveBeenCalled();
  });

  it('lets a non-viewer member import, refuses a viewer', async () => {
    const editor = build({ memberRole: 'EDITOR' });
    await expect(
      editor.svc.createImportDatasetService(OWNER, DRAFT.id, DTO),
    ).resolves.toBeDefined();

    const viewer = build({ memberRole: 'VIEWER' });
    await expect(
      viewer.svc.createImportDatasetService(OWNER, DRAFT.id, DTO),
    ).rejects.toMatchObject({ statusCode: 403 });
    expect(viewer.datasetDrafts.createDraftService).not.toHaveBeenCalled();
  });

  it('refuses a user with no access to the draft or no membership at all', async () => {
    const none = build({ draft: null });
    await expect(
      none.svc.createImportDatasetService(OWNER, DRAFT.id, DTO),
    ).rejects.toMatchObject({ statusCode: 404 });

    const outsider = build({});
    await expect(
      outsider.svc.createImportDatasetService(OWNER, DRAFT.id, DTO),
    ).rejects.toMatchObject({ statusCode: 403 });
    expect(outsider.datasetDrafts.createDraftService).not.toHaveBeenCalled();
  });

  it('refuses a data source the workspace does not own, before connecting to it', async () => {
    const { svc, datasetDrafts } = build({
      ownsWorkspace: true,
      source: null,
    });
    await expect(
      svc.createImportDatasetService(OWNER, DRAFT.id, DTO),
    ).rejects.toMatchObject({
      statusCode: 404,
      message: 'Data source not found',
    });
    expect(datasetDrafts.createDraftService).not.toHaveBeenCalled();
  });

  it.each([
    ['SAVED', 409],
    ['ABANDONED', 409],
  ])('refuses a %s draft', async (status, code) => {
    const { svc, datasetDrafts } = build({
      ownsWorkspace: true,
      draft: { ...DRAFT, status },
    });
    await expect(
      svc.createImportDatasetService(OWNER, DRAFT.id, DTO),
    ).rejects.toMatchObject({ statusCode: code });
    expect(datasetDrafts.createDraftService).not.toHaveBeenCalled();
  });

  it('refuses a target that is also an input, and a repeated input', async () => {
    const { svc, datasetDrafts } = build({ ownsWorkspace: true });
    await expect(
      svc.createImportDatasetService(OWNER, DRAFT.id, {
        ...DTO,
        featureTags: ['FI101.PV', 'U101FBP.lab'],
      }),
    ).rejects.toMatchObject({ statusCode: 400 });
    await expect(
      svc.createImportDatasetService(OWNER, DRAFT.id, {
        ...DTO,
        featureTags: ['FI101.PV', ' FI101.PV '],
      }),
    ).rejects.toMatchObject({ statusCode: 400 });
    expect(datasetDrafts.createDraftService).not.toHaveBeenCalled();
  });

  it('abandons the dataset draft and leaves the model draft untouched when a step fails', async () => {
    const boom = new Error('PI unreachable');
    const { svc, prisma, datasetDrafts } = build({
      ownsWorkspace: true,
      materialize: jest.fn().mockRejectedValue(boom),
    });

    await expect(
      svc.createImportDatasetService(OWNER, DRAFT.id, DTO),
    ).rejects.toBe(boom);

    expect(datasetDrafts.abandonDraftService).toHaveBeenCalledWith(
      OWNER,
      'dsdraft-1',
    );
    expect(datasetDrafts.saveDraftAsDatasetService).not.toHaveBeenCalled();
    expect(prisma.modelDraft.update).not.toHaveBeenCalled();
  });

  it('still reports the original failure when abandoning also fails', async () => {
    const boom = new Error('PI unreachable');
    const { svc, datasetDrafts } = build({
      ownsWorkspace: true,
      materialize: jest.fn().mockRejectedValue(boom),
    });
    datasetDrafts.abandonDraftService.mockRejectedValue(new Error('db down'));

    await expect(
      svc.createImportDatasetService(OWNER, DRAFT.id, DTO),
    ).rejects.toBe(boom);
  });
});

describe('raw feature spec (MODEL-IMPORT-002)', () => {
  it('writes the identity spec beside the BRONZE and points the row at it BEFORE promote', async () => {
    const { svc, prisma, datasetDrafts } = build({ ownsWorkspace: true });

    await svc.createImportDatasetService(OWNER, DRAFT.id, DTO);

    expect(mockSpec).toHaveBeenCalledWith({
      source_key: 'drafts/dd/artifacts/b/data_bronze.parquet',
      target_y: 'U101FBP.lab',
    });
    expect(prisma.datasetArtifact.update).toHaveBeenCalledWith({
      where: { id: 'bronze-1' },
      data: { featureSpecKey: 'drafts/dd/artifacts/b/feature_spec.json' },
    });
    // promote copies the BRONZE row's featureSpecKey, so order is the point.
    expect(
      prisma.datasetArtifact.update.mock.invocationCallOrder[0],
    ).toBeLessThan(
      datasetDrafts.promoteDraftArtifactToFinalService.mock
        .invocationCallOrder[0],
    );
  });

  it('abandons the dataset draft if writing the spec fails', async () => {
    const { svc, datasetDrafts } = build({ ownsWorkspace: true });
    const boom = new Error('python down');
    mockSpec.mockRejectedValue(boom);

    await expect(
      svc.createImportDatasetService(OWNER, DRAFT.id, DTO),
    ).rejects.toBe(boom);
    expect(
      datasetDrafts.promoteDraftArtifactToFinalService,
    ).not.toHaveBeenCalled();
    expect(datasetDrafts.abandonDraftService).toHaveBeenCalled();
  });
});

describe('replacing the previous import dataset (MODEL-IMPORT-002)', () => {
  it('reclaims the old bytes, then deletes it, only after the new one is linked', async () => {
    const { svc, prisma } = build({
      ownsWorkspace: true,
      previousDatasetId: 'old-dataset',
    });

    await svc.createImportDatasetService(OWNER, DRAFT.id, DTO);

    expect(mockPost).toHaveBeenCalledTimes(2);
    expect(mockPost).toHaveBeenCalledWith(
      '/v1/preprocess/artifacts/reclaim',
      { object_key: 'old/artifacts/f/data_bronze.parquet' },
      1000,
    );
    expect(prisma.dataset.delete).toHaveBeenCalledWith({
      where: { id: 'old-dataset' },
    });
    expect(prisma.modelDraft.update.mock.invocationCallOrder[0]).toBeLessThan(
      prisma.dataset.delete.mock.invocationCallOrder[0] as number,
    );
    // Reclaim before the rows are gone: after the delete nothing could find them.
    expect(mockPost.mock.invocationCallOrder[1]).toBeLessThan(
      prisma.dataset.delete.mock.invocationCallOrder[0] as number,
    );
  });

  it('looks only for an import dataset in this workspace', async () => {
    const { svc, prisma } = build({
      ownsWorkspace: true,
      previousDatasetId: 'old-dataset',
    });
    await svc.createImportDatasetService(OWNER, DRAFT.id, DTO);
    expect(prisma.dataset.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: 'old-dataset',
          workspaceId: 'ws-1',
          pipelineConfig: { path: ['origin'], equals: 'model-import' },
        },
      }),
    );
  });

  it.each([
    ['a model points at it', { models: 1 }],
    ['a saved version was built from it', { versions: 1 }],
    ['a training run used it', { runs: 2 }],
  ])('keeps it when %s', async (_why, references) => {
    const { svc, prisma } = build({
      ownsWorkspace: true,
      previousDatasetId: 'old-dataset',
      references,
    });
    await svc.createImportDatasetService(OWNER, DRAFT.id, DTO);
    expect(prisma.dataset.delete).not.toHaveBeenCalled();
    expect(mockPost).not.toHaveBeenCalled();
  });

  it('never touches a dataset the user picked themselves or another draft’s import', async () => {
    const picked = build({
      ownsWorkspace: true,
      previousDatasetId: 'user-dataset',
      previous: null, // no origin marker -> the query finds nothing
    });
    await picked.svc.createImportDatasetService(OWNER, DRAFT.id, DTO);
    expect(picked.prisma.dataset.delete).not.toHaveBeenCalled();

    const other = build({
      ownsWorkspace: true,
      previousDatasetId: 'old-dataset',
      previous: {
        id: 'old-dataset',
        pipelineConfig: { origin: 'model-import', modelDraftId: 'another' },
      },
    });
    await other.svc.createImportDatasetService(OWNER, DRAFT.id, DTO);
    expect(other.prisma.dataset.delete).not.toHaveBeenCalled();
  });

  it('does nothing on a first import', async () => {
    const { svc, prisma } = build({ ownsWorkspace: true });
    await svc.createImportDatasetService(OWNER, DRAFT.id, DTO);
    expect(prisma.dataset.findFirst).not.toHaveBeenCalled();
    expect(prisma.dataset.delete).not.toHaveBeenCalled();
  });

  it('still succeeds when cleaning the previous dataset fails', async () => {
    const { svc } = build({
      ownsWorkspace: true,
      previousDatasetId: 'old-dataset',
      deleteFails: true,
    });
    await expect(
      svc.createImportDatasetService(OWNER, DRAFT.id, DTO),
    ).resolves.toMatchObject({ statusCode: 201 });
  });
});
