/* eslint-disable @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-call -- jest mocks are `any` by design */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { Readable } from 'node:stream';
import { AppException } from '@softsensor/common';
import * as pythonClient from '@/lib/python-client';
import { readCsvConfig } from '@/lib/csv-source';
import { DataSourceAuthorizedService } from './data-source.authorized.service';

jest.mock('@/lib/python-client', () => ({
  ...jest.requireActual<typeof pythonClient>('@/lib/python-client'),
  postMultipartFileToPython: jest.fn(),
  postToPython: jest.fn(),
}));

/**
 * CSV-B1. A CSV source is its file: the row is written only after python has
 * stored and described the file, the config is never client-writable, and a
 * replace never overwrites the previous object.
 */

const postToPython = jest.mocked(pythonClient.postMultipartFileToPython);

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
  postToPython.mockImplementation((_path, parts) =>
    Promise.resolve(pythonAnswer(parts.fields.key_prefix, over)),
  );
}

const field = (value: string) => ({ type: 'field', value });

function csvRequest(
  over: {
    filename?: string;
    fields?: Record<string, unknown>;
    /** What the multipart stream carried; `truncated` = it hit the size cap. */
    content?: string;
    truncated?: boolean;
    noFile?: boolean;
  } = {},
) {
  // A real stream, as the multipart plugin hands one over: the service pipes it
  // to a temp file, so what reaches python is read back from disk.
  const file = Readable.from([
    Buffer.from(over.content ?? 'timestamp,TI-1,FI-2\n1,2,3\n'),
  ]) as Readable & { truncated: boolean };
  file.truncated = over.truncated ?? false;
  const upload = {
    filename: over.filename ?? 'readings.csv',
    fields: over.fields ?? { name: field('Lab import') },
    file,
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
    const [path, parts] = postToPython.mock.calls[0];
    expect(path).toBe('/v1/data-sources/csv/upload');
    const match = /^csv-sources\/([^/]+)\/([^/]+)\/$/.exec(
      parts.fields.key_prefix,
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
      objectKey: `${parts.fields.key_prefix}data.csv`,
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

    expect(postToPython.mock.calls[0][1].fields.timestamp_column).toBe(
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

  it('answers 413 when the stream was cut at the limit, and never calls python', async () => {
    const { service, db } = makeService();

    await expect(
      service.createCsvDataSourceService(
        OWNER,
        csvRequest({ truncated: true }),
      ),
    ).rejects.toMatchObject({ statusCode: 413 });
    expect(postToPython).not.toHaveBeenCalled();
    expect(db.dataSource.create).not.toHaveBeenCalled();
  });

  it('refuses an empty file before talking to python', async () => {
    const { service } = makeService();

    await expect(
      service.createCsvDataSourceService(OWNER, csvRequest({ content: '' })),
    ).rejects.toMatchObject({ statusCode: 400 });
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

    const prefix = postToPython.mock.calls[0][1].fields.key_prefix;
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

// The upload can be 10 GiB, so it lands on disk, not in memory. A temp file that
// outlives its request is a disk leak the size of the upload, every time.
describe('the temp file an upload is streamed to', () => {
  const leftovers = (before: string[]) =>
    readdirSync(tmpdir()).filter(
      (n) => n.startsWith('csv-upload-') && !before.includes(n),
    );
  const snapshot = () =>
    readdirSync(tmpdir()).filter((n) => n.startsWith('csv-upload-'));

  it('holds exactly the uploaded bytes while python is called, then is gone', async () => {
    let seen: { exists: boolean; content: string } | undefined;
    postToPython.mockImplementation((_path, parts) => {
      seen = {
        exists: existsSync(parts.file.path),
        content: readFileSync(parts.file.path, 'utf8'),
      };
      return Promise.resolve(pythonAnswer(parts.fields.key_prefix));
    });
    const before = snapshot();
    const { service } = makeService();

    await service.createCsvDataSourceService(
      OWNER,
      csvRequest({ content: 'timestamp,TI-1\n2026-01-01 00:00:00,5\n' }),
    );

    expect(seen).toEqual({
      exists: true,
      content: 'timestamp,TI-1\n2026-01-01 00:00:00,5\n',
    });
    expect(leftovers(before)).toEqual([]);
  });

  it('is gone when python refuses the file', async () => {
    postToPython.mockRejectedValue(
      new AppException({ statusCode: 400, message: 'no', type: 'ERROR' }),
    );
    const before = snapshot();
    const { service } = makeService();

    await expect(
      service.createCsvDataSourceService(OWNER, csvRequest()),
    ).rejects.toMatchObject({ statusCode: 400 });

    expect(leftovers(before)).toEqual([]);
  });

  it('is gone when the stream was cut at the size limit', async () => {
    const before = snapshot();
    const { service } = makeService();

    await expect(
      service.createCsvDataSourceService(
        OWNER,
        csvRequest({ truncated: true }),
      ),
    ).rejects.toMatchObject({ statusCode: 413 });

    expect(leftovers(before)).toEqual([]);
  });

  it('is gone after a replace, too', async () => {
    pythonStoresWhatItIsGiven();
    const before = snapshot();
    const { service } = makeService();

    await service.replaceCsvFileService(
      OWNER,
      'src-1',
      csvRequest({ fields: {} }),
    );

    expect(leftovers(before)).toEqual([]);
  });
});

// A 10 GiB file left behind is 10 GiB of storage for good, so the files go with
// the row that pointed at them — but only after the row has changed, and a
// failed clean-up never turns a finished request into an error.
describe('removing stored CSV files', () => {
  const purge = jest.mocked(pythonClient.postToPython);

  const stored = (uploadId: string) => ({
    objectKey: `csv-sources/src-1/${uploadId}/data.csv`,
    checksum: 'abc',
    sizeBytes: 10,
    fileName: 'readings.csv',
    columns: ['TI-1'],
    timestampColumn: 'timestamp',
    rowCount: 1,
    from: null,
    to: null,
    numericColumns: ['TI-1'],
    nonNumericColumns: [],
    warnings: [],
    uploadId,
    uploadedAt: '2026-11-19T00:00:00.000Z',
  });

  beforeEach(() => {
    purge.mockReset();
    purge.mockResolvedValue({ deleted: 1 });
  });

  function deletable(type = 'csv') {
    const made = makeService({ $transaction: jest.fn().mockResolvedValue([]) });
    made.db.dataSource.findUnique.mockResolvedValue(
      row({ type, config: stored('up-1') }),
    );
    (made.db.dataSource as Record<string, unknown>).delete = jest.fn();
    return made;
  }

  it('deleting a CSV source purges every upload under it, after the row is gone', async () => {
    const { service, db } = deletable();

    await service.deleteDataSourceService('owner-1', 'src-1');

    expect(db.$transaction).toHaveBeenCalledTimes(1);
    expect(purge).toHaveBeenCalledTimes(1);
    expect(purge.mock.calls[0][0]).toBe('/v1/data-sources/csv/delete');
    expect(purge.mock.calls[0][1]).toEqual({
      key_prefix: 'csv-sources/src-1/',
    });
  });

  it('a clean-up that fails does not fail the delete', async () => {
    purge.mockRejectedValue(new Error('storage down'));
    const { service } = deletable();

    await expect(
      service.deleteDataSourceService('owner-1', 'src-1'),
    ).resolves.toMatchObject({ statusCode: 200 });
  });

  it('deleting a source that is not CSV purges nothing', async () => {
    const { service } = deletable('aveva');

    await service.deleteDataSourceService('owner-1', 'src-1');

    expect(purge).not.toHaveBeenCalled();
  });

  it('replacing purges only the previous upload, once the row points at the new file', async () => {
    pythonStoresWhatItIsGiven();
    const { service, db } = makeService();
    db.dataSource.findUnique.mockResolvedValue(
      row({ config: stored('up-old') }),
    );

    await service.replaceCsvFileService(
      OWNER,
      'src-1',
      csvRequest({ fields: {} }),
    );

    expect(db.dataSource.update).toHaveBeenCalledTimes(1);
    expect(purge).toHaveBeenCalledTimes(1);
    expect(purge.mock.calls[0][1]).toEqual({
      key_prefix: 'csv-sources/src-1/up-old/',
    });
  });

  it('replacing a source that never had a file purges nothing', async () => {
    pythonStoresWhatItIsGiven();
    const { service } = makeService();

    await service.replaceCsvFileService(
      OWNER,
      'src-1',
      csvRequest({ fields: {} }),
    );

    expect(purge).not.toHaveBeenCalled();
  });

  it('a replace python refuses purges nothing: the old file is still the source’s file', async () => {
    postToPython.mockRejectedValue(
      new AppException({ statusCode: 400, message: 'bad file', type: 'ERROR' }),
    );
    const { service, db } = makeService();
    db.dataSource.findUnique.mockResolvedValue(
      row({ config: stored('up-old') }),
    );

    await expect(
      service.replaceCsvFileService(OWNER, 'src-1', csvRequest({ fields: {} })),
    ).rejects.toMatchObject({ statusCode: 400 });

    expect(db.dataSource.update).not.toHaveBeenCalled();
    expect(purge).not.toHaveBeenCalled();
  });
});

describe('a stored file whose row could not be written (CSV-B4)', () => {
  // Upload goes through postMultipartFileToPython (answering like python); the
  // delete is a plain postToPython call, acknowledged or refused per test.
  const remove = jest.mocked(pythonClient.postToPython);
  function pythonWith(deleteFails = false) {
    pythonStoresWhatItIsGiven();
    remove.mockReset();
    if (deleteFails) remove.mockRejectedValue(new Error('storage down'));
    else remove.mockResolvedValue({ deleted: 1 });
  }
  const deletes = () => remove.mock.calls;

  it('create: the object just stored is deleted, and the original error still surfaces', async () => {
    pythonWith();
    const { service, db } = makeService();
    db.dataSource.create.mockRejectedValue(new Error('db down'));

    await expect(
      service.createCsvDataSourceService(OWNER, csvRequest()),
    ).rejects.toThrow('db down');

    const uploaded = postToPython.mock.calls[0][1].fields.key_prefix;
    expect(deletes()).toHaveLength(1);
    // Exactly the upload just made, never the whole source or its siblings.
    expect(deletes()[0][1]).toEqual({ key_prefix: uploaded });
  });

  it('replace: the NEW object is deleted and the previous file is left alone', async () => {
    pythonWith();
    const { service, db } = makeService();
    db.dataSource.findUnique.mockResolvedValue(
      row({
        config: {
          objectKey: 'csv-sources/src-1/up-old/data.csv',
          checksum: 'abc',
          sizeBytes: 10,
          fileName: 'old.csv',
          columns: ['TI-1'],
          timestampColumn: 'timestamp',
          rowCount: 1,
          from: null,
          to: null,
          numericColumns: ['TI-1'],
          nonNumericColumns: [],
          warnings: [],
          uploadId: 'up-old',
          uploadedAt: '2026-11-19T00:00:00.000Z',
        },
      }),
    );
    db.dataSource.update.mockRejectedValue(new Error('db down'));

    await expect(
      service.replaceCsvFileService(OWNER, 'src-1', csvRequest({ fields: {} })),
    ).rejects.toThrow('db down');

    const uploaded = postToPython.mock.calls[0][1].fields.key_prefix;
    expect(deletes()).toHaveLength(1);
    expect(deletes()[0][1]).toEqual({ key_prefix: uploaded });
    expect(uploaded).not.toContain('up-old');
  });

  it('a clean-up that itself fails does not hide the original error', async () => {
    pythonWith(true);
    const { service, db } = makeService();
    db.dataSource.create.mockRejectedValue(new Error('db down'));

    await expect(
      service.createCsvDataSourceService(OWNER, csvRequest()),
    ).rejects.toThrow('db down');
  });
});
