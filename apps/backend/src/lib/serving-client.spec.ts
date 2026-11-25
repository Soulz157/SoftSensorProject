import { predictRows, servingBaseUrlFor } from './serving-client';
import { env } from '@/config/env.config';

/**
 * MODEL-IMPORT-004. A model uploaded from outside the platform is scored ONLY by
 * the isolated serving instance built for it. When that instance is not
 * configured the call is refused — it is never sent to the shared instance.
 */

jest.mock('@/config/env.config', () => ({
  env: {
    SERVING_API_URL: 'http://shared:8100/',
    SERVING_IMPORTED_API_URL: 'http://isolated:8101/',
  },
}));

const mutableEnv = env as unknown as {
  SERVING_API_URL: string;
  SERVING_IMPORTED_API_URL: string;
};

const OK_BODY = {
  predictions: [1.5],
  modelId: 'm1',
  version: 1,
  inputTagCheck: {
    requiredColumns: [],
    receivedColumns: [],
    unusedColumns: [],
  },
};

let fetchMock: jest.Mock<Promise<unknown>, [string, RequestInit?]>;

beforeEach(() => {
  mutableEnv.SERVING_API_URL = 'http://shared:8100/';
  mutableEnv.SERVING_IMPORTED_API_URL = 'http://isolated:8101/';
  fetchMock = jest
    .fn<Promise<unknown>, [string, RequestInit?]>()
    .mockResolvedValue({
      ok: true,
      json: () => Promise.resolve(OK_BODY),
    });
  global.fetch = fetchMock as unknown as typeof fetch;
});

describe('servingBaseUrlFor', () => {
  it('sends an uploaded model to the isolated instance, trailing slash trimmed', () => {
    expect(servingBaseUrlFor('imported')).toBe('http://isolated:8101');
  });

  it.each(['ridge', 'random_forest', 'lstm', undefined])(
    'sends %s to the shared instance, exactly as before',
    (algorithm) => {
      expect(servingBaseUrlFor(algorithm)).toBe('http://shared:8100');
    },
  );

  it('refuses an uploaded model when no isolated instance is configured', () => {
    mutableEnv.SERVING_IMPORTED_API_URL = '';
    expect(() => servingBaseUrlFor('imported')).toThrow(
      /dedicated, isolated instance.*SERVING_IMPORTED_API_URL/,
    );
  });
});

describe('predictRows routing', () => {
  const rows = [{ a: 1 }];

  it('scores an uploaded model on the isolated instance only', async () => {
    await predictRows({ modelId: 'm1', algorithm: 'imported', rows });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe(
      'http://isolated:8101/v1/models/m1/predict',
    );
  });

  it('never falls back to the shared instance when the isolated one is missing', async () => {
    mutableEnv.SERVING_IMPORTED_API_URL = '';

    await expect(
      predictRows({ modelId: 'm1', algorithm: 'imported', rows }),
    ).rejects.toMatchObject({ statusCode: 503 });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('scores a trained model on the shared instance', async () => {
    await predictRows({ modelId: 'm1', algorithm: 'ridge', rows });
    await predictRows({ modelId: 'm1', rows });

    expect(fetchMock.mock.calls.map((c) => c[0])).toEqual([
      'http://shared:8100/v1/models/m1/predict',
      'http://shared:8100/v1/models/m1/predict',
    ]);
  });
});
