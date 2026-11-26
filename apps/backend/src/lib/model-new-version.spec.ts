import { newVersionRefusal } from './model-new-version';

describe('newVersionRefusal (MODEL-IMPORT-006/008)', () => {
  const next = { featureColumns: ['A', 'B'], targetY: 'Y', sourceIds: ['s1'] };

  it('checks inputs only against an uploaded current version', () => {
    const uploaded = {
      version: 1,
      algorithm: 'imported',
      sourceRun: { featureColumns: ['A', 'C'], targetY: 'Y' },
    };
    expect(newVersionRefusal(uploaded, next, null)).toMatch(
      /missing C; adds B/,
    );
    expect(
      newVersionRefusal({ ...uploaded, algorithm: 'xgboost' }, next, null),
    ).toBeNull();
  });

  it('always checks the lab tag and the live source', () => {
    const trained = {
      version: 4,
      algorithm: 'xgboost',
      sourceRun: { featureColumns: null, targetY: 'Z' },
    };
    expect(newVersionRefusal(trained, next, null)).toMatch(/predicts Y/);
    expect(newVersionRefusal(null, next, 's2')).toMatch(
      /different data source/,
    );
    expect(newVersionRefusal(null, next, 's1')).toBeNull();
  });
});
