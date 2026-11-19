/* eslint-disable @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-call -- jest mocks are `any` by design */
import { AppException } from '@softsensor/common';
import * as pythonClient from '@/lib/python-client';
import { readCsvConfig } from '@/lib/csv-source';
import { DataSourceAuthorizedService } from './data-source.authorized.service';

jest.mock('@/lib/python-client', () => ({
  ...jest.requireActual<typeof pythonClient>('@/lib/python-client'),
  postMultipartToPython: jest.fn(),
}));

/**
 * CSV-B1. A CSV source is its file: the row is written only after python has
 * stored and described the file, the config is never client-writable, and a
 * replace never overwrites the previous object.
 */

const postToPython = jest.mocked(pythonClient.postMultipartToPython);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const OWNER = { id: 'owner-1', role: 'USER' } as never;

const pythonAnswer = (
  keyPrefix: string,
  over: Record<string, unknown> = {},
) => ({
  object_key: `${keyPrefix}data.csv`,
  checksum: 'abc123',
  size_bytes: 40,
  file_name: 'readings.csv',
  columns: ['TI-1', 'FI-2'],
  timestamp_column: 'timestamp',
  row_count: 3,
  from_time: '2026-01-01T00:00:00',
  to_time: '2026-01-01T02:00:00',
  numeric_columns: ['TI-1', 'FI-2'],
  non_numeric_columns: [],
  warnings: [],
  ...over,
});

/** Python answering for whatever prefix it was handed, like the real one. */
function pythonStoresWhatItIsGiven(over: Record<string, unknown> = {}) {
  postToPython.mockImplementation((_path, form) =>
    Promise.resolve(pythonAnswer(form.get('key_prefix') as string, over)),
  );
}

const field = (value: string) => ({ type: 'field', value });

function csvRequest(
  over: {
    filename?: string;
    fields?: Record<string, unknown>;
    toBuffer?: jest.Mock;
    noFile?: boolean;
  } = {},
) {
  const upload = {
    filename: over.filename ?? 'readings.csv',
    fields: over.fields ?? { name: field('Lab import') },
    toBuffer:
      over.toBuffer ??
      jest.fn().mockResolvedValue(Buffer.from('timestamp,TI-1,FI-2\n')),
  };
  return {
    file: jest.fn().mockResolvedValue(over.noFile ? undefined : upload),
  } as never;
}

const row = (over: Record<string, unknown> = {}) => ({
  id: 'src-1',
  name: 'Lab import',
  type: 'csv',
  host: '',
  username: '',
  secretCiphertext: 'cipher',
  dbName: '',
  config: null,
  status: 'connected',
  createdById: 'owner-1',
  workspaceId: null,
  createdAt: new Date('2026-01-01'),
  updatedAt: new Date('2026-01-02'),
  createdBy: { firstName: 'A', lastName: 'B' },
  ...over,
});

function makeService(overrides: Record<string, unknown> = {}) {
  const create = jest.fn((args: { data: Record<string, unknown> }) =>
    Promise.resolve(row(args.data)),
  );
  const update = jest.fn((args: { data: Record<string, unknown> }) =>
    Promise.resolve(row(args.data)),
  );
  const db = {
    workspace: { findFirst: jest.fn().mockResolvedValue({ id: 'ws-1' }) },
    dataSource: {
      create,
      update,
      findUnique: jest.fn().mockResolvedValue(row()),
    },
    workspaceLog: { create: jest.fn() },
    $transaction: jest.fn((fn: (t: unknown) => unknown) => fn(db)),
    ...overrides,
  };
  return { service: new DataSourceAuthorizedService(db as never), db };
}

beforeEach(() => {
  postToPython.mockReset();
});

describe('createCsvDataSourceService', () => {
  it('stores the file first, then writes the row under the same source id', async () => {
    pythonStoresWhatItIsGiven();
    const { service, db } = makeService();

    const res = await service.createCsvDataSourceService(OWNER, csvRequest());

    expect(postToPython).toHaveBeenCalledTimes(1);
    const [path, form] = postToPython.mock.calls[0] as [string, FormData];
    expect(path).toBe('/v1/data-sources/csv/upload');
    const match = /^csv-sources\/([^/]+)\/([^/]+)\/$/.exec(
      form.get('key_prefix') as string,
    );
    expect(match?.[1]).toMatch(UUID);
    expect(match?.[2]).toMatch(UUID);

    const data = db.dataSource.create.mock.calls[0][0].data;
    // The id minted for the prefix is the row's id: file and row cannot drift.
    expect(data.id).toBe(match?.[1]);
    expect(data).toMatchObject({
      name: 'Lab import',
      type: 'csv',
      createdById: 'owner-1',
      workspaceId: null,
    });
    const config = readCsvConfig(data.config);
    expect(config).toMatchObject({
      columns: ['TI-1', 'FI-2'],
      timestampColumn: 'timestamp',
      rowCount: 3,
      from: '2026-01-01T00:00:00',
      to: '2026-01-01T02:00:00',
      objectKey: `${form.get('key_prefix') as string}data.csv`,
      uploadId: match?.[2],
    });
    expect(res.statusCode).toBe(201);
  });

  it('passes a chosen time column on to python', async () => {
    pythonStoresWhatItIsGiven();
    const { service } = makeService();

    await service.createCsvDataSourceService(
      OWNER,
      csvRequest({
        fields: { name: field('x'), timestampColumn: field('logged') },
      }),
    );

    expect(postToPython.mock.calls[0][1].get('timestamp_column')).toBe(
      'logged',
    );
  });

  it('writes no row when python refuses the file, and relays why', async () => {
    postToPython.mockRejectedValue(
      new AppException({
        statusCode: 400,
        message: 'The file has a header but no data rows.',
        type: 'ERROR',
      }),
    );
    const { service, db } = makeService();

    await expect(
      service.createCsvDataSourceService(OWNER, csvRequest()),
    ).rejects.toMatchObject({
      statusCode: 400,
      message: 'The file has a header but no data rows.',
    });
    expect(db.dataSource.create).not.toHaveBeenCalled();
  });

  it('refuses an object key python did not store under the prefix it was given', async () => {
    postToPython.mockResolvedValue(
      pythonAnswer('csv-sources/someone-else/their-upload/'),
    );
    const { service, db } = makeService();

    await expect(
      service.createCsvDataSourceService(OWNER, csvRequest()),
    ).rejects.toMatchObject({ statusCode: 502 });
    expect(db.dataSource.create).not.toHaveBeenCalled();
  });

  it.each([
    ['no file', { noFile: true }, 400, 'No file uploaded'],
    ['a non-csv file', { filename: 'data.xlsx' }, 400, 'Upload a .csv file'],
    ['no name', { fields: {} }, 400, 'Connection name is required'],
    [
      'a bad workspace id',
      { fields: { name: field('x'), workspaceId: field('not-a-uuid') } },
      400,
      'Invalid workspace',
    ],
  ])(
    'refuses %s before talking to python',
    async (_label, over, status, message) => {
      const { service, db } = makeService();

      await expect(
        service.createCsvDataSourceService(OWNER, csvRequest(over)),
      ).rejects.toMatchObject({ statusCode: status, message });
      expect(postToPython).not.toHaveBeenCalled();
      expect(db.dataSource.create).not.toHaveBeenCalled();
    },
  );

  it('answers 413 for a file over the limit', async () => {
    const tooLarge = Object.assign(new Error('too large'), {
      code: 'FST_REQ_FILE_TOO_LARGE',
    });
    const { service } = makeService();

    await expect(
      service.createCsvDataSourceService(
        OWNER,
        csvRequest({ toBuffer: jest.fn().mockRejectedValue(tooLarge) }),
      ),
    ).rejects.toMatchObject({ statusCode: 413 });
    expect(postToPython).not.toHaveBeenCalled();
  });

  it('shares only into a workspace the creator belongs to', async () => {
    const { service, db } = makeService({
      workspace: { findFirst: jest.fn().mockResolvedValue(null) },
    });

    await expect(
      service.createCsvDataSourceService(
        OWNER,
        csvRequest({
          fields: {
            name: field('x'),
            workspaceId: field('3f0e4a64-7c1d-4b8e-9a52-1d6f2c8b7e10'),
          },
        }),
      ),
    ).rejects.toMatchObject({ statusCode: 404 });
    expect(postToPython).not.toHaveBeenCalled();
    expect(db.dataSource.create).not.toHaveBeenCalled();
  });
});

describe('replaceCsvFileService', () => {
  it('writes a NEW upload prefix and changes only the config', async () => {
    pythonStoresWhatItIsGiven({ columns: ['TI-1'] });
    const { service, db } = makeService();

    const res = await service.replaceCsvFileService(
      OWNER,
      'src-1',
      csvRequest({ fields: {} }),
    );

    const prefix = postToPython.mock.calls[0][1].get('key_prefix') as string;
    expect(prefix).toMatch(/^csv-sources\/src-1\/[^/]+\/$/);
    const args = db.dataSource.update.mock.calls[0][0];
    expect(args.where).toEqual({ id: 'src-1' });
    expect(Object.keys(args.data)).toEqual(['config']);
    expect(readCsvConfig(args.data.config)?.columns).toEqual(['TI-1']);
    expect(res.statusCode).toBe(200);
  });

  it('is the owner’s only, and only for a CSV source', async () => {
    const asMember = makeService();
    await expect(
      asMember.service.replaceCsvFileService(
        { id: 'member-1', role: 'USER' } as never,
        'src-1',
        csvRequest(),
      ),
    ).rejects.toMatchObject({ statusCode: 404 });

    const notCsv = makeService();
    notCsv.db.dataSource.findUnique.mockResolvedValue(row({ type: 'aveva' }));
    await expect(
      notCsv.service.replaceCsvFileService(OWNER, 'src-1', csvRequest()),
    ).rejects.toMatchObject({ statusCode: 404 });

    expect(postToPython).not.toHaveBeenCalled();
  });
});

describe('the plain create/update routes cannot reach a CSV config', () => {
  const plain = {
    name: 'x',
    host: '',
    username: '',
    password: '',
    dbName: '',
  };

  it('create refuses type csv', async () => {
    const { service, db } = makeService();

    await expect(
      service.createDataSourceService('owner-1', { ...plain, type: 'csv' }),
    ).rejects.toMatchObject({ statusCode: 400 });
    expect(db.dataSource.create).not.toHaveBeenCalled();
  });

  it('update ignores config, host and the rest for a CSV source', async () => {
    const { service, db } = makeService();

    await service.updateDataSourceService('owner-1', 'src-1', {
      name: 'renamed',
      host: 'evil',
      config: { objectKey: 'datasets/another/artifacts/secret/data.parquet' },
    });

    expect(db.dataSource.update.mock.calls[0][0].data).toEqual({
      name: 'renamed',
    });
  });

  it('update still renames and shares a CSV source', async () => {
    const { service, db } = makeService();

    await service.updateDataSourceService('owner-1', 'src-1', {
      workspaceId: '11111111-1111-1111-1111-111111111111',
    });

    expect(db.dataSource.update.mock.calls[0][0].data).toEqual({
      workspaceId: '11111111-1111-1111-1111-111111111111',
    });
  });

  it('a source cannot change to or from CSV', async () => {
    const toOther = makeService();
    await expect(
      toOther.service.updateDataSourceService('owner-1', 'src-1', {
        type: 'aveva',
      }),
    ).rejects.toMatchObject({ statusCode: 400 });

    const toCsv = makeService();
    toCsv.db.dataSource.findUnique.mockResolvedValue(row({ type: 'aveva' }));
    await expect(
      toCsv.service.updateDataSourceService('owner-1', 'src-1', {
        type: 'csv',
      }),
    ).rejects.toMatchObject({ statusCode: 400 });

    expect(toOther.db.dataSource.update).not.toHaveBeenCalled();
    expect(toCsv.db.dataSource.update).not.toHaveBeenCalled();
  });

  it('a non-CSV source still updates every field as before', async () => {
    const { service, db } = makeService();
    db.dataSource.findUnique.mockResolvedValue(row({ type: 'aveva' }));

    await service.updateDataSourceService('owner-1', 'src-1', {
      name: 'n',
      host: 'h',
      dbName: 'd',
      config: { port: 5432 },
    });

    expect(db.dataSource.update.mock.calls[0][0].data).toEqual({
      name: 'n',
      host: 'h',
      dbName: 'd',
      config: { port: 5432 },
    });
  });
});
