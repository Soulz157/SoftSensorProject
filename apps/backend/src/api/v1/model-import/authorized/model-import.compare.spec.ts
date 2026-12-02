/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access -- jest mocks are `any` by design */
import { ModelImportAuthorizedService } from './model-import.authorized.service';
import { referenceCompare } from '@/lib/python-preprocess-client';
import { predictRows } from '@/lib/serving-client';

jest.mock('@/lib/python-client', () => ({
  postToPython: jest.fn(),
  PYTHON_TIMEOUT: { metadata: 1000, preprocess: 1000 },
}));
jest.mock('@/lib/python-preprocess-client', () => ({
  writeIdentityFeatureSpec: jest.fn(),
  referenceCompare: jest.fn(),
}));
jest.mock('@/lib/serving-client', () => ({ predictRows: jest.fn() }));

/**
 * MODEL-IMPORT-010. A new version's upload and the model's live version are
 * compared over the SAME reference rows; anything that prevents that is a
 * stated reason, never a failed page.
 */

const USER = { id: 'user-1', role: 'MEMBER' } as Auth.UserPayload;
const DRAFT = {
  id: 'draft-1',
  workspaceId: 'ws-1',
  status: 'ACTIVE',
  targetModelId: 'model-9',
};
const RUN = {
  goldObjectKey: 'drafts/d/artifacts/f/data_bronze.parquet',
  predictionsKey: 'drafts/d/runs/r/predictions.parquet',
};
const LIVE = { id: 'v-3', version: 3, featureSpecKey: 'spec.json' };

const mockCompare = referenceCompare as jest.Mock;
const mockPredict = predictRows as jest.Mock;

function build(
  over: {
    draft?: object;
    run?: object | null;
    live?: object | null;
    descriptor?: object;
  } = {},
) {
  const prisma: any = {
    modelDraft: {
      findFirst: jest.fn().mockResolvedValue(over.draft ?? DRAFT),
    },
    modelTrainingRun: {
      findFirst: jest
        .fn()
        .mockResolvedValue(over.run === undefined ? RUN : over.run),
    },
    modelVersion: {
      findFirst: jest
        .fn()
        .mockResolvedValue(over.live === undefined ? LIVE : over.live),
    },
    model: { create: jest.fn() },
    modelVersionCreate: jest.fn(),
  };
  const descriptor = {
    getDescriptorByVersionIdService: jest.fn().mockResolvedValue({
      data: {
        modelId: 'model-9',
        algorithm: 'xgboost',
        sequenceLength: null,
        featureColumns: ['A_lag1'],
        ...over.descriptor,
      },
    }),
  };
  const svc = new ModelImportAuthorizedService(
    prisma as never,
    {} as never,
    {} as never,
    { start: jest.fn() } as never,
    descriptor as never,
  );
  return { svc, prisma, descriptor };
}

beforeEach(() => {
  mockCompare.mockReset().mockResolvedValue({
    rows: [
      { timestamp: 't1', y_true: 1, y_pred_upload: 1, features: { A_lag1: 5 } },
      { timestamp: 't2', y_true: 2, y_pred_upload: 2, features: { A_lag1: 6 } },
      { timestamp: 't3', y_true: 3, y_pred_upload: 4, features: { A_lag1: 7 } },
    ],
    upload_rows: 4,
    skipped_rows: 1,
  });
  mockPredict.mockReset().mockResolvedValue({ predictions: [2, 2, null] });
});

describe('compareWithLiveVersionService', () => {
  it('scores both on the identical rows, dropping one the live version could not score', async () => {
    const { svc, prisma } = build();

    const res = await svc.compareWithLiveVersionService(USER, 'draft-1');

    expect(mockCompare).toHaveBeenCalledWith({
      source_key: RUN.goldObjectKey,
      predictions_key: RUN.predictionsKey,
      feature_spec_key: 'spec.json',
      feature_columns: ['A_lag1'],
    });
    expect(mockPredict).toHaveBeenCalledWith({
      modelId: 'model-9',
      algorithm: 'xgboost',
      rows: [{ A_lag1: 5 }, { A_lag1: 6 }, { A_lag1: 7 }],
    });
    expect(res.data).toMatchObject({
      comparable: true,
      version: 3,
      rows: 2,
      skippedRows: 2,
      // Over rows t1, t2: upload exact, live predicts 2 for both.
      upload: { rmse: 0, mae: 0, r2: 1 },
      current: { mae: 0.5 },
    });
    expect(prisma.model.create).not.toHaveBeenCalled();
  });

  it('routes an uploaded live version through its own algorithm', async () => {
    const { svc } = build({ descriptor: { algorithm: 'imported' } });
    await svc.compareWithLiveVersionService(USER, 'draft-1');
    expect(mockPredict.mock.calls[0][0].algorithm).toBe('imported');
  });

  it.each([
    [{ run: null }, 'Check the uploaded model first'],
    [{ live: null }, 'no live version'],
    [{ descriptor: { sequenceLength: 24 } }, 'sequence model'],
  ])('says why it cannot compare %#', async (over, reason) => {
    const { svc } = build(over);
    const res = await svc.compareWithLiveVersionService(USER, 'draft-1');
    expect(res.data).toMatchObject({ comparable: false });
    expect((res.data as { reason: string }).reason).toContain(reason);
  });

  it('turns a failure to rebuild the inputs into a reason, not an error', async () => {
    mockCompare.mockRejectedValue(
      new Error('The reference rows do not carry B'),
    );
    const { svc } = build();
    const res = await svc.compareWithLiveVersionService(USER, 'draft-1');
    expect(res.data).toMatchObject({ comparable: false });
    expect((res.data as { reason: string }).reason).toContain('do not carry B');
  });

  it('refuses a draft that is not a new version', async () => {
    const { svc } = build({ draft: { ...DRAFT, targetModelId: null } });
    await expect(
      svc.compareWithLiveVersionService(USER, 'draft-1'),
    ).rejects.toMatchObject({ statusCode: 409 });
  });
});
