/* eslint-disable @typescript-eslint/no-unsafe-member-access -- jest mocks are `any` by design */
import * as pythonClient from '@/lib/python-client';
import { DataSourceConnectService } from './data-source.connect.service';

jest.mock('@/lib/crypto', () => ({
  decryptSecret: () => '',
  encryptSecret: () => '',
}));
jest.mock('@/lib/python-client', () => ({
  ...jest.requireActual<typeof pythonClient>('@/lib/python-client'),
  postToPython: jest.fn(),
}));

/**
 * CSV-B2. Reading rows from a CSV source: the object key comes from the
 * source's server-written config and nowhere else, tags are checked against
 * the file's own columns, and a source with no file says so.
 */

const postToPython = jest.mocked(pythonClient.postToPython);

const CONFIG = {
  objectKey: 'csv-sources/src-1/up-1/data.csv',
  checksum: 'abc',
  sizeBytes: 10,
  fileName: 'readings.csv',
  columns: ['TI-1', 'FI-2'],
  timestampColumn: 'timestamp',
  rowCount: 3,
  from: '2026-01-01T00:00:00',
  to: '2026-01-01T02:00:00',
  numericColumns: ['TI-1', 'FI-2'],
  nonNumericColumns: [],
  warnings: [],
  uploadId: 'up-1',
  uploadedAt: '2026-11-19T00:00:00.000Z',
};

function serviceFor(row: Record<string, unknown> | null) {
  const db = {
    dataSource: {
      findFirst: jest.fn().mockResolvedValue(
        row && {
          id: 'src-1',
          type: 'csv',
          host: '',
          username: '',
          dbName: '',
          secretCiphertext: '',
          config: CONFIG,
          ...row,
        },
      ),
    },
  };
  return new DataSourceConnectService(db as never);
}

beforeEach(() => {
  postToPython.mockReset();
  postToPython.mockResolvedValue({ rows: [], truncated: false });
});

describe('fetch from a CSV source', () => {
  it('asks python for the stored object, the chosen tags and the time column', async () => {
    const res = await serviceFor({}).fetchById('u-1', 'src-1', {
      tagList: ['FI-2', 'TI-1'],
      startTime: '2026-01-01 01:00:00',
      endTime: '2026-01-01 02:00:00',
      maxRows: 500,
    });

    expect(postToPython).toHaveBeenCalledTimes(1);
    const [path, body] = postToPython.mock.calls[0];
    expect(path).toBe('/v1/data-sources/csv/rows');
    expect(body).toEqual({
      object_key: 'csv-sources/src-1/up-1/data.csv',
      columns: ['FI-2', 'TI-1'],
      timestamp_column: 'timestamp',
      start_time: '2026-01-01 01:00:00',
      end_time: '2026-01-01 02:00:00',
      limit: 500,
    });
    expect(res.data).toEqual({ rows: [], truncated: false });
  });

  it('leaves the range and the cap out when the caller sends none', async () => {
    await serviceFor({}).fetchById('u-1', 'src-1', { tagList: ['TI-1'] });

    expect(postToPython.mock.calls[0][1]).toEqual({
      object_key: 'csv-sources/src-1/up-1/data.csv',
      columns: ['TI-1'],
      timestamp_column: 'timestamp',
    });
  });

  it('asks python to average per bucket when the caller sends an interval', async () => {
    await serviceFor({}).fetchById('u-1', 'src-1', {
      tagList: ['TI-1'],
      summaryDuration: '5m',
    });

    expect(postToPython.mock.calls[0][1]).toEqual({
      object_key: 'csv-sources/src-1/up-1/data.csv',
      columns: ['TI-1'],
      timestamp_column: 'timestamp',
      interval: '5m',
    });
  });

  it('never takes the object key from the request', async () => {
    await serviceFor({}).fetchById('u-1', 'src-1', {
      tagList: ['TI-1'],
      // A hostile body: fields the DTO does not define must not reach python.
      ...({ objectKey: 'datasets/another/artifacts/x/data.parquet' } as object),
    });

    expect((postToPython.mock.calls[0][1] as any).object_key).toBe(
      'csv-sources/src-1/up-1/data.csv',
    );
  });

  it('refuses a tag that is not a column of the file, naming it', async () => {
    await expect(
      serviceFor({}).fetchById('u-1', 'src-1', { tagList: ['TI-1', 'nope'] }),
    ).rejects.toMatchObject({
      statusCode: 400,
      message: expect.stringContaining('nope') as string,
    });
    expect(postToPython).not.toHaveBeenCalled();
  });

  it('refuses an empty tag list', async () => {
    await expect(
      serviceFor({}).fetchById('u-1', 'src-1', { tagList: [] }),
    ).rejects.toMatchObject({ statusCode: 400 });
    expect(postToPython).not.toHaveBeenCalled();
  });

  it.each([
    ['a source saved before files were kept', {}],
    ['a config with a half-formed key', { objectKey: 'x' }],
  ])('says %s has no file', async (_label, config) => {
    await expect(
      serviceFor({ config }).fetchById('u-1', 'src-1', { tagList: ['TI-1'] }),
    ).rejects.toMatchObject({
      statusCode: 400,
      message: expect.stringContaining('no file') as string,
    });
    expect(postToPython).not.toHaveBeenCalled();
  });

  it('is 404 for a source the caller cannot see', async () => {
    await expect(
      serviceFor(null).fetchById('u-2', 'src-1', { tagList: ['TI-1'] }),
    ).rejects.toMatchObject({ statusCode: 404 });
    expect(postToPython).not.toHaveBeenCalled();
  });
});
