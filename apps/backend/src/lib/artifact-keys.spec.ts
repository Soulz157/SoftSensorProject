import {
  RETENTION_PERMANENT,
  RETENTION_REFERENCED,
  RETENTION_SWEEPABLE,
  classForKey,
  csvSourceKey,
  csvSourcePrefix,
  csvSourceScope,
  draftRunKey,
  isDraftRunKey,
  isModelImportKey,
  isModelImportPrefix,
  modelImportKey,
  modelImportPrefix,
  modelRunKey,
  tmpKey,
  versionKey,
} from './artifact-keys';

/**
 * MODEL-SERVE-007-T03/V02/V03. The TS half of the resolver.
 *
 * This file exists because the resolver is MIRRORED, not shared: python's
 * `class_for_key` has its own tests in apps/python/tests/test_object_store.py
 * and nothing links the two. A divergence between them is silent — the same
 * key would be classed one way by the write path and another by anything on
 * this side — so both halves carry the same cases deliberately.
 */
describe('csv source keys (CSV-B1)', () => {
  it('builds the prefix python accepts, and a file key under it', () => {
    const prefix = csvSourcePrefix('src-1', 'up-1');

    expect(prefix).toBe('csv-sources/src-1/up-1/');
    expect(csvSourceKey(prefix)).toBe('csv-sources/src-1/up-1/data.csv');
  });

  it('names every upload of a source by a prefix that cannot match a sibling', () => {
    expect(csvSourceScope('src-1')).toBe('csv-sources/src-1/');
    // the trailing slash is what keeps src-1 from matching src-10
    expect(
      csvSourcePrefix('src-10', 'up-1').startsWith(csvSourceScope('src-1')),
    ).toBe(false);
  });

  it('classes a csv source file as referenced, never sweepable', () => {
    // Same case python's test_a_csv_file_is_referenced_not_sweepable pins.
    expect(classForKey('csv-sources/src-1/up-1/data.csv')).toBe(
      RETENTION_REFERENCED,
    );
  });
});

describe('classForKey', () => {
  it('gives the shared drafts/ root two different classes (V02)', () => {
    const run = draftRunKey('d1', 'r1', 'model.joblib');
    const artifact = 'drafts/d1/artifacts/a1/data_gold.parquet';

    expect(classForKey(run)).toBe(RETENTION_REFERENCED);
    expect(classForKey(artifact)).toBe(RETENTION_SWEEPABLE);
    // Asserted together on purpose: a resolver dispatching on the first path
    // segment sends both to the same class and still passes a test that
    // checks only one of them.
    expect(classForKey(run)).not.toBe(classForKey(artifact));
  });

  it('classes a rootless legacy dataset key as the dataset class (V03)', () => {
    // No named root at all — the case a first-segment resolver gets wrong.
    expect(classForKey(versionKey('ds-1', 'v-1'))).toBe(RETENTION_SWEEPABLE);
    expect(classForKey('ds-1/artifacts/a1/data.parquet')).toBe(
      RETENTION_SWEEPABLE,
    );
    expect(classForKey(tmpKey('ds-1', 'job-1', 1))).toBe(RETENTION_SWEEPABLE);
  });

  it('classes the operational records as permanent', () => {
    expect(
      classForKey('inference/m1/v1/dt=2026-09-12/hour=09/predictions.parquet'),
    ).toBe(RETENTION_PERMANENT);
    expect(
      classForKey('serving-logs/m1/v1/dt=2026-09-12/hour=09/abc.parquet'),
    ).toBe(RETENTION_PERMANENT);
  });

  it('classes model run outputs as referenced', () => {
    expect(classForKey(modelRunKey('m1', 'r1', 'model.joblib'))).toBe(
      RETENTION_REFERENCED,
    );
  });

  it('classes a batch prediction output as sweepable', () => {
    expect(classForKey('predictions/m1/j1/output.parquet')).toBe(
      RETENTION_SWEEPABLE,
    );
  });
});

describe('isDraftRunKey', () => {
  it('requires exactly four segments with `runs` second', () => {
    expect(isDraftRunKey(draftRunKey('d1', 'r1', 'model.joblib'))).toBe(true);
    expect(isDraftRunKey('drafts/d1/artifacts/a1/data.parquet')).toBe(false);
    expect(isDraftRunKey('drafts/d1/runs/r1/')).toBe(false);
    expect(isDraftRunKey('drafts/d1/runs/r1/extra/model.joblib')).toBe(false);
    expect(isDraftRunKey('models/m1/runs/r1/model.joblib')).toBe(false);
  });

  it('refuses traversal segments', () => {
    expect(isDraftRunKey('drafts/../runs/r1/model.joblib')).toBe(false);
    expect(isDraftRunKey('drafts/d1/runs/./model.joblib')).toBe(false);
  });
});

// MODEL-IMPORT-003. The TS twin of object_store.py's `is_model_import_*` and of
// its `class_for_key` change: an uploaded model is the user's only copy until
// Save, referenced by a ModelImport row, so it must never class as sweepable.
describe('uploaded model keys', () => {
  const prefix = modelImportPrefix('draft-1', 'import-1');

  it('builds drafts/{draftId}/imports/{importId}/ and always names the file model.joblib', () => {
    expect(prefix).toBe('drafts/draft-1/imports/import-1/');
    expect(modelImportKey(prefix)).toBe(
      'drafts/draft-1/imports/import-1/model.joblib',
    );
    expect(isModelImportPrefix(prefix)).toBe(true);
    expect(isModelImportKey(modelImportKey(prefix))).toBe(true);
  });

  it.each([
    'drafts/draft-1/imports/',
    'drafts/draft-1/imports/import-1',
    'drafts/draft-1/runs/run-1/',
    'drafts/draft-1/artifacts/a-1/',
    'drafts/../imports/import-1/',
    'drafts/draft-1/imports/../',
    'drafts/draft-1/imports/a/b/',
    'models/draft-1/imports/import-1/',
    'drafts/dr aft/imports/import-1/',
    '',
  ])('refuses %j as an import prefix', (bad) => {
    expect(isModelImportPrefix(bad)).toBe(false);
  });

  it('is not confused with a run output or a dataset draft artifact', () => {
    expect(isDraftRunKey(modelImportKey(prefix))).toBe(false);
    expect(isModelImportKey('drafts/d1/runs/r1/model.joblib')).toBe(false);
    expect(isModelImportKey(`${prefix}other.bin`)).toBe(false);
    expect(isModelImportKey('drafts/d1/imports/../model.joblib')).toBe(false);
  });

  it('classes the uploaded model as referenced, and nothing else new under drafts/', () => {
    expect(classForKey(modelImportKey(prefix))).toBe(RETENTION_REFERENCED);
    expect(classForKey(`${prefix}other.bin`)).toBe(RETENTION_SWEEPABLE);
    expect(classForKey('drafts/d1/artifacts/a1/data_bronze.parquet')).toBe(
      RETENTION_SWEEPABLE,
    );
    expect(classForKey(draftRunKey('d1', 'r1', 'model.joblib'))).toBe(
      RETENTION_REFERENCED,
    );
  });
});
