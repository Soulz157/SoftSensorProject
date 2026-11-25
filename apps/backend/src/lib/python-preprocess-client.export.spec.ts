import { postToPython } from './python-client';
import {
  presignArtifact,
  presignExportArtifact,
} from './python-preprocess-client';

jest.mock('./python-client', () => ({
  postToPython: jest.fn(),
  PYTHON_TIMEOUT: { metadata: 1000, test: 1000, preprocess: 1000 },
}));

const post = postToPython as jest.Mock;

// The Dataset Detail dialog's Export CSV download always failed: the python
// connector read a parquet footer off export.csv. It now answers with
// `row_count: null` for the CSV export, and only the export path may accept
// that — a parquet artifact's count stays a hard guarantee for training.
const exportResponse = {
  data_url: 'https://store.example/ds/artifacts/e/export.csv?sig=x',
  sidecar_urls: {},
  checksum: 'abc',
  row_count: null,
  bucket: 'datasets',
  expires_at: '2026-11-24T00:15:00+00:00',
};

describe('presignExportArtifact', () => {
  beforeEach(() => post.mockReset());

  it('accepts the CSV export, whose row count is unknown', async () => {
    post.mockResolvedValue(exportResponse);

    const res = await presignExportArtifact({
      source_key: 'ds/artifacts/e/export.csv',
    });

    expect(res.data_url).toBe(exportResponse.data_url);
    expect(post).toHaveBeenCalledWith(
      '/v1/preprocess/artifacts/presign',
      { source_key: 'ds/artifacts/e/export.csv', sidecars: [] },
      1000,
    );
  });

  it('leaves presignArtifact strict: a null row count still refuses', async () => {
    post.mockResolvedValue(exportResponse);

    await expect(
      presignArtifact({ source_key: 'ds/artifacts/e/export.csv' }),
    ).rejects.toThrow();
  });
});
