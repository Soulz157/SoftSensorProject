import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import type { SavedDataSource } from '@/lib/mock-data-sources'
import {
  csvRowsToDataset,
  csvSourceColumns,
  csvSourceHasFile,
  csvSourceRange,
  pickCsvInterval,
  type CsvRowsResponse,
} from '@/lib/csv-source'
import { sourcesWithoutTagListing } from '@/lib/dataset-fetch'

vi.mock('next-auth/react', () => ({
  getSession: vi.fn().mockResolvedValue({ user: { accessToken: 'tok' } }),
  signOut: vi.fn(),
}))

const source = (
  type: SavedDataSource['type'],
  config: SavedDataSource['config'] = null,
): SavedDataSource => ({
  id: `id-${type}`,
  name: type,
  type,
  host: '',
  username: '',
  dbName: '',
  config,
  status: 'connected',
  lastUsed: '2026-11-19',
  createdBy: 'me',
})

describe('csvSourceColumns', () => {
  it('reads the columns the server stored for a CSV source', () => {
    const s = source('csv', { columns: ['TI-1', 'FI-2'], rowCount: 3 })

    expect(csvSourceColumns(s)).toEqual(['TI-1', 'FI-2'])
    expect(csvSourceHasFile(s)).toBe(true)
  })

  it.each([
    ['a connection saved before files were kept', source('csv', {})],
    ['a null config', source('csv', null)],
    ['an empty column list', source('csv', { columns: [] })],
    [
      'a PI source, whatever its config holds',
      source('aveva', { columns: ['X'] }),
    ],
  ])('reads %s as having no file', (_label, s) => {
    expect(csvSourceColumns(s)).toBeNull()
    expect(csvSourceHasFile(s)).toBe(false)
  })
})

const slice = (
  rows: CsvRowsResponse['rows'],
  columns = ['TI-1', 'FI-2'],
): CsvRowsResponse => ({
  columns,
  timestamp_column: 'timestamp',
  rows,
  truncated: false,
  row_limit: 1000,
  scanned_rows: rows.length,
  skipped_unreadable_time: 0,
})

describe('csvRowsToDataset', () => {
  it('shapes a slice like the PI path: server text timestamps, Good numbers', () => {
    const ds = csvRowsToDataset(
      slice([
        ['2026-01-01T00:00:00', 1.5, 10],
        ['2026-01-01T01:00:00', 2.5, 11],
      ]),
    )

    expect(ds.tags).toEqual(['TI-1', 'FI-2'])
    expect(ds.rows.map(r => r.timestamp)).toEqual([
      '2026-01-01 00:00:00',
      '2026-01-01 01:00:00',
    ])
    expect(ds.rows[0]!.cells['TI-1']).toEqual({ value: 1.5, status: 'Good' })
  })

  it('reads a blank or non-finite value as a Bad cell carrying 0', () => {
    const ds = csvRowsToDataset(slice([['2026-01-01T00:00:00', null, 10]]))

    expect(ds.rows[0]!.cells['TI-1']).toEqual({ value: 0, status: 'Bad' })
    expect(ds.rows[0]!.cells['FI-2']).toEqual({ value: 10, status: 'Good' })
  })

  it('sorts by time and merges two rows that share one', () => {
    const ds = csvRowsToDataset(
      slice([
        ['2026-01-01T02:00:00', 3, 30],
        ['2026-01-01T00:00:00', 1, 10],
        ['2026-01-01T00:00:00', 9, 90],
      ]),
    )

    expect(ds.rows.map(r => r.timestamp)).toEqual([
      '2026-01-01 00:00:00',
      '2026-01-01 02:00:00',
    ])
    // the later row of a shared time wins, as in the PI path
    expect(ds.rows[0]!.cells['TI-1']).toEqual({ value: 9, status: 'Good' })
  })

  it('numbers the rows a minute apart when the file has no time column', () => {
    const ds = csvRowsToDataset(
      slice([
        [null, 1, 10],
        [null, 2, 20],
      ]),
    )

    const [a, b] = ds.rows.map(r => Date.parse(r.timestamp))
    expect(b! - a!).toBe(60_000)
  })

  it('an empty slice is an empty dataset that still names its tags', () => {
    expect(csvRowsToDataset(slice([]))).toEqual({
      tags: ['TI-1', 'FI-2'],
      rows: [],
    })
  })
})

describe('sourcesWithoutTagListing', () => {
  it('leaves PI and a CSV source that holds a file out of the unlisted set', () => {
    const unlisted = sourcesWithoutTagListing([
      source('aveva'),
      source('csv', { columns: ['TI-1'] }),
      source('sql'),
      source('api'),
      source('csv', {}),
    ])

    expect(unlisted.map(s => `${s.type}:${csvSourceHasFile(s)}`)).toEqual([
      'sql:false',
      'api:false',
      'csv:false',
    ])
  })
})

// The server reads a multipart upload's text fields only if they arrive BEFORE
// the file, and the browser can write the multipart boundary only if nobody has
// set a JSON content type over it.
describe('uploading a CSV through dataSourceService', () => {
  const calls: { url: string; init: RequestInit }[] = []

  beforeEach(() => {
    calls.length = 0
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string, init: RequestInit) => {
        calls.push({ url, init })
        return Promise.resolve(
          new Response(JSON.stringify({ data: { id: 'src-1' } }), {
            status: 200,
          }),
        )
      }),
    )
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  const file = () =>
    new File(['a,b\n1,2\n'], 'readings.csv', { type: 'text/csv' })

  it('sends the text fields before the file, and no JSON content type', async () => {
    const { dataSourceService } = await import('@/services/data-sources')

    await dataSourceService.createCsv({
      name: 'Lab import',
      workspaceId: '3f0e4a64-7c1d-4b8e-9a52-1d6f2c8b7e10',
      timestampColumn: 'logged',
      file: file(),
    })

    const { url, init } = calls[0]!
    expect(url).toMatch(/\/api\/v1\/authorized\/data-source\/csv$/)
    expect(init.method).toBe('POST')
    const body = init.body as FormData
    expect([...body.keys()]).toEqual([
      'name',
      'workspaceId',
      'timestampColumn',
      'file',
    ])
    expect(body.get('name')).toBe('Lab import')
    expect(new Headers(init.headers).has('Content-Type')).toBe(false)
    expect(new Headers(init.headers).get('Authorization')).toBe('Bearer tok')
  })

  it('omits the optional fields it was not given', async () => {
    const { dataSourceService } = await import('@/services/data-sources')

    await dataSourceService.createCsv({
      name: 'Lab import',
      workspaceId: null,
      file: file(),
    })

    expect([...(calls[0]!.init.body as FormData).keys()]).toEqual([
      'name',
      'file',
    ])
  })

  it('replaces a file with PUT to the source’s csv route', async () => {
    const { dataSourceService } = await import('@/services/data-sources')

    await dataSourceService.replaceCsv('src-1', { file: file() })

    const { url, init } = calls[0]!
    expect(url).toMatch(/\/api\/v1\/authorized\/data-source\/src-1\/csv$/)
    expect(init.method).toBe('PUT')
    expect(new Headers(init.headers).has('Content-Type')).toBe(false)
  })

  it('still sends a JSON body as JSON', async () => {
    const { dataSourceService } = await import('@/services/data-sources')

    await dataSourceService.update('src-1', { name: 'renamed' })

    expect(new Headers(calls[0]!.init.headers).get('Content-Type')).toBe(
      'application/json',
    )
  })
})

describe('pickCsvInterval', () => {
  const file = (from: string, to: string, rowCount: number) =>
    source('csv', { columns: ['A'], from, to, rowCount })

  it('keeps the files own cadence when it fits: hourly data stays hourly', () => {
    // 721 rows over 30 days -> one row an hour.
    expect(
      pickCsvInterval(file('2026-01-01T00:00:00', '2026-01-31T00:00:00', 721), 1),
    ).toBe('1h')
  })

  it('does not invent a finer interval than the data has', () => {
    // 3 rows over 2 hours: native step is 1h, never 1s.
    expect(
      pickCsvInterval(file('2026-01-01T00:00:00', '2026-01-01T02:00:00', 3), 1),
    ).toBe('1h')
  })

  it('coarsens until the result fits the browser cap', () => {
    // 1 Hz for 2 years is 63M buckets at 1s; the first interval that fits in
    // 200k buckets is 10m (105k), not 5m (210k).
    expect(
      pickCsvInterval(
        file('2026-01-01T00:00:00', '2027-12-31T00:00:00', 63_000_000),
        1,
      ),
    ).toBe('10m')
  })

  it('allows fewer buckets for a wide selection', () => {
    const wide = file('2026-01-01T00:00:00', '2026-01-08T00:00:00', 604_801)
    // One tag: 7 days at 1s is 605k buckets > 200k, so 10s (60k) fits.
    expect(pickCsvInterval(wide, 1)).toBe('10s')
    // 100 tags cap rows at 30k, so it must coarsen further.
    expect(pickCsvInterval(wide, 100)).toBe('30s')
  })

  it('falls back to a minute when the file does not say', () => {
    expect(pickCsvInterval(source('csv', { columns: ['A'] }), 1)).toBe('1m')
    expect(pickCsvInterval(source('aveva', null), 1)).toBe('1m')
  })
})

describe('csvSourceRange', () => {
  it('is the files span in the wizards fetch time format', () => {
    expect(
      csvSourceRange(
        source('csv', {
          columns: ['A'],
          from: '2026-01-01T00:00:00',
          to: '2026-01-02T12:30:00',
        }),
      ),
    ).toEqual({ startTime: '2026-01-01 00:00:00', endTime: '2026-01-02 12:30:00' })
  })

  it('is null for a file with no readable span', () => {
    expect(csvSourceRange(source('csv', { columns: ['A'], from: null, to: null }))).toBeNull()
    expect(csvSourceRange(source('aveva', null))).toBeNull()
  })
})
