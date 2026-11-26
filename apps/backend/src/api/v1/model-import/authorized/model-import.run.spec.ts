/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access -- jest mocks are `any` by design */
import { ModelImportAuthorizedService } from './model-import.authorized.service';

/**
 * MODEL-IMPORT-004. Starting the sandbox check launches an ordinary run whose
 * algorithm is `imported`. Launching it is what EXECUTES the uploaded file, so
 * it needs the manage rule, the draft's own import dataset, and an upload — and
 * it creates no Model.
 */

const USER = { id: 'user-1', role: 'MEMBER' } as Auth.UserPayload;
const DRAFT_ID = 'draft-1';

const DRAFT = {
  id: DRAFT_ID,
  name: 'Boiler efficiency',
  workspaceId: 'ws-1',
  status: 'ACTIVE',
  datasetId: 'dataset-1',
  targetY: 'U101FBP.lab',
};

const UPLOAD = { id: 'import-1', status: 'UPLOADED' };
const DATASET = {
  id: 'dataset-1',
  pipelineConfig: {
    origin: 'model-import',
    featureTags: ['FI101.PV', 'TI205.PV'],
  },
};

function build(
  over: {
    draft?: object | null;
    ownsWorkspace?: boolean;
    memberRole?: string | null;
    upload?: object | null;
    dataset?: object | null;
    final?: object | null;
    launchFails?: boolean;
  } = {},
) {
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
      findFirst: jest
        .fn()
        .mockResolvedValue(over.upload === undefined ? UPLOAD : over.upload),
      update: jest.fn().mockResolvedValue({}),
    },
    dataset: {
      findFirst: jest
        .fn()
        .mockResolvedValue(over.dataset === undefined ? DATASET : over.dataset),
    },
    datasetArtifact: {
      findFirst: jest
        .fn()
        .mockResolvedValue(
          over.final === undefined ? { id: 'final-1' } : over.final,
        ),
    },
    model: { create: jest.fn() },
  };
  const runs = {
    launchDraftRun: over.launchFails
      ? jest.fn().mockRejectedValue(new Error('no container slot'))
      : jest.fn().mockResolvedValue({ id: 'run-1' }),
  };
  const svc = new ModelImportAuthorizedService(
    prisma as never,
    {} as never,
    runs as never,
    { start: jest.fn().mockResolvedValue(undefined) } as never,
  );
  return { svc, prisma, runs };
}

describe('ModelImportAuthorizedService.startImportRunService', () => {
  it('launches an imported run on the draft’s import dataset, in the model’s own tags', async () => {
    const { svc, prisma, runs } = build({ ownsWorkspace: true });

    const res = await svc.startImportRunService(USER, DRAFT_ID, {});

    expect(runs.launchDraftRun).toHaveBeenCalledWith(DRAFT_ID, {
      goldArtifactId: 'final-1',
      targetY: 'U101FBP.lab',
      algorithm: 'imported',
      hyperparameters: { importId: 'import-1' },
      trainTestSplit: 0.5,
      featureColumns: ['FI101.PV', 'TI205.PV'],
    });
    expect(res.data).toEqual({ runId: 'run-1', importId: 'import-1' });
    // Persistence boundary (CLAUDE.md §8): checking a model never makes one.
    expect(prisma.model.create).not.toHaveBeenCalled();
  });

  it('only ever looks at an import dataset of this workspace', async () => {
    const { svc, prisma } = build({ ownsWorkspace: true });
    await svc.startImportRunService(USER, DRAFT_ID, { trainTestSplit: 0.7 });
    expect(prisma.dataset.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: 'dataset-1',
          workspaceId: 'ws-1',
          pipelineConfig: { path: ['origin'], equals: 'model-import' },
        },
      }),
    );
  });

  it('uses the evaluation split the caller asked for', async () => {
    const { svc, runs } = build({ ownsWorkspace: true });
    await svc.startImportRunService(USER, DRAFT_ID, { trainTestSplit: 0.7 });
    expect(runs.launchDraftRun.mock.calls[0][1].trainTestSplit).toBe(0.7);
  });

  it('marks the upload VALIDATING BEFORE the container can finish', async () => {
    const { svc, prisma, runs } = build({ ownsWorkspace: true });
    await svc.startImportRunService(USER, DRAFT_ID, {});
    expect(prisma.modelImport.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'import-1' },
        data: expect.objectContaining({ status: 'VALIDATING' }),
      }),
    );
    expect(prisma.modelImport.update.mock.invocationCallOrder[0]).toBeLessThan(
      runs.launchDraftRun.mock.invocationCallOrder[0],
    );
  });

  it('puts the status back when the launch itself fails', async () => {
    const { svc, prisma } = build({ ownsWorkspace: true, launchFails: true });
    await expect(svc.startImportRunService(USER, DRAFT_ID, {})).rejects.toThrow(
      'no container slot',
    );
    expect(prisma.modelImport.update).toHaveBeenLastCalledWith({
      where: { id: 'import-1' },
      data: { status: 'UPLOADED' },
    });
  });

  it('refuses a viewer: starting the check is what runs the file', async () => {
    const { svc, runs } = build({ memberRole: 'VIEWER' });
    await expect(
      svc.startImportRunService(USER, DRAFT_ID, {}),
    ).rejects.toMatchObject({ statusCode: 403 });
    expect(runs.launchDraftRun).not.toHaveBeenCalled();
  });

  it.each([
    ['no draft the caller can reach', { draft: null }, 404],
    ['a closed draft', { draft: { ...DRAFT, status: 'SAVED' } }, 409],
    [
      'no import dataset picked yet',
      { draft: { ...DRAFT, datasetId: null } },
      409,
    ],
    ['no target yet', { draft: { ...DRAFT, targetY: null } }, 409],
    ['nothing uploaded', { upload: null }, 409],
    [
      'a check already running',
      { upload: { ...UPLOAD, status: 'VALIDATING' } },
      409,
    ],
    ['a dataset that is not an import dataset', { dataset: null }, 409],
    [
      'an import dataset with no recorded tags',
      {
        dataset: {
          id: 'dataset-1',
          pipelineConfig: { origin: 'model-import' },
        },
      },
      409,
    ],
    ['an import dataset with no saved data', { final: null }, 409],
  ])('refuses %s', async (_why, over, status) => {
    const { svc, runs } = build({ ownsWorkspace: true, ...over });
    await expect(
      svc.startImportRunService(USER, DRAFT_ID, {}),
    ).rejects.toMatchObject({ statusCode: status });
    expect(runs.launchDraftRun).not.toHaveBeenCalled();
  });
});

describe('a check on a reference-file dataset (MODEL-IMPORT-007)', () => {
  it('scores every reference row', async () => {
    const { svc, runs } = build({
      ownsWorkspace: true,
      dataset: {
        ...DATASET,
        pipelineConfig: {
          ...DATASET.pipelineConfig,
          inputOrigin: 'reference-file',
        },
      },
    });
    await svc.startImportRunService(USER, DRAFT_ID, {});
    expect(runs.launchDraftRun.mock.calls[0][1].hyperparameters).toEqual({
      importId: 'import-1',
      scoreAllRows: true,
    });
  });
});
