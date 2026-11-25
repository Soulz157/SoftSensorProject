import {
  MODEL_FILE_EXTENSIONS,
  PythonModelImportUploadSchema,
  isAllowedModelFileName,
  isImportDatasetConfig,
  maxModelImportUploadBytes,
} from './model-import';

describe('isAllowedModelFileName', () => {
  it.each(['m.joblib', 'M.PKL', 'weights.pickle', '  spaced.JobLib  '])(
    'accepts %j',
    (name) => {
      expect(isAllowedModelFileName(name)).toBe(true);
    },
  );

  it.each([
    'model.exe',
    'weights.onnx',
    'archive.zip',
    'noextension',
    'x.joblib.sh',
    'joblib',
    '',
  ])('refuses %j', (name) => {
    expect(isAllowedModelFileName(name)).toBe(false);
  });

  it('lists exactly the three pickle-family extensions', () => {
    expect([...MODEL_FILE_EXTENSIONS]).toEqual(['.joblib', '.pkl', '.pickle']);
  });
});

describe('maxModelImportUploadBytes', () => {
  it('defaults to 256 MB and is a plain positive byte count', () => {
    expect(maxModelImportUploadBytes()).toBe(256 * 1024 * 1024);
  });
});

describe('PythonModelImportUploadSchema', () => {
  const ok = {
    object_key: 'drafts/d/imports/i/model.joblib',
    size_bytes: 10,
    checksum: 'f'.repeat(64),
    file_name: 'm.pkl',
  };

  it('parses what the connector sends', () => {
    expect(PythonModelImportUploadSchema.parse(ok)).toEqual(ok);
  });

  it.each([
    ['a non-hex checksum', { checksum: 'z'.repeat(64) }],
    ['a short checksum', { checksum: 'abc' }],
    ['an empty file', { size_bytes: 0 }],
    ['a missing key', { object_key: '' }],
  ])('refuses %s', (_why, patch) => {
    expect(
      PythonModelImportUploadSchema.safeParse({ ...ok, ...patch }).success,
    ).toBe(false);
  });
});

describe('isImportDatasetConfig', () => {
  it('recognises the recipe the upload path writes', () => {
    expect(isImportDatasetConfig({ origin: 'model-import', x: 1 })).toBe(true);
  });

  it.each([
    ['no origin key', { tags: ['a'] }],
    ['another origin', { origin: 'data-studio' }],
    ['null', null],
    ['an array', [{ origin: 'model-import' }]],
    ['a string', 'model-import'],
    ['undefined', undefined],
  ])('does not mistake %s for one', (_label, config) => {
    expect(isImportDatasetConfig(config)).toBe(false);
  });
});
