import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import type { SavedDataSource } from '@/lib/mock-data-sources'
import { csvSourceColumns, csvSourceHasFile } from '@/lib/csv-source'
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
