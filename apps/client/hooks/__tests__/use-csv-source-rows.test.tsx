import { describe, it, expect, vi, beforeEach } from 'vitest'
import { act, renderHook, waitFor } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import type { SavedDataSource } from '@/lib/mock-data-sources'
import {
  dwCsvDatasetAtom,
  dwCsvFileNameAtom,
  dwFetchStateAtom,
  dwSelectedSourcesAtom,
  dwSelectedTagsAtom,
} from '@/store/dataset-studio'
import { useCsvSourceRows } from '../dataset/use-csv-source-rows'

const h = vi.hoisted(() => ({ fetchData: vi.fn(), warm: vi.fn() }))
vi.mock('@/services/data-sources', () => ({
  dataSourceService: { fetchData: h.fetchData },
}))
// The BRONZE warm talks to the draft API; its own behaviour is pinned in
// `use-dataset-bronze-warm.test.ts`. Here only WHEN it is asked for matters.
vi.mock('../dataset/use-dataset-bronze-warm', () => ({
  useDatasetBronzeWarm: () => h.warm,
}))

/**
 * CSV-B2. A dataset whose single selected source is a CSV source with a file
 * reads its rows from the server into the atoms the browser CSV path fills.
 */

const csvSource = (over: Partial<SavedDataSource> = {}): SavedDataSource => ({
  id: 'src-1',
  name: 'Lab file',
  type: 'csv',
  host: '',
  username: '',
  dbName: '',
  config: {
    columns: ['TI-1', 'FI-2'],
    fileName: 'readings.csv',
    // 1,441 rows over a day: one a minute.
    rowCount: 1441,
    from: '2026-01-01T00:00:00',
    to: '2026-01-02T00:00:00',
  },
  status: 'connected',
  lastUsed: '2026-11-19',
  createdBy: 'me',
  ...over,
})

const answer = (over: Record<string, unknown> = {}) => ({
  data: {
    columns: ['TI-1'],
    timestamp_column: 'timestamp',
    rows: [['2026-01-01T00:00:00', 1.5]],
    truncated: false,
    row_limit: 200_000,
    scanned_rows: 1,
    skipped_unreadable_time: 0,
    ...over,
  },
})

let store: ReturnType<typeof createStore>

function setup(sources: SavedDataSource[], tags: string[]) {
  store.set(dwSelectedSourcesAtom, sources)
  store.set(dwSelectedTagsAtom, tags)
  return renderHook(() => useCsvSourceRows(), {
    wrapper: ({ children }) => <Provider store={store}>{children}</Provider>,
  })
}

beforeEach(() => {
  store = createStore()
  h.fetchData.mockReset()
  h.fetchData.mockResolvedValue(answer())
  h.warm.mockReset()
})

describe('useCsvSourceRows', () => {
  it('loads the selected tags into the csv atoms and reports the outcome', async () => {
    h.fetchData.mockResolvedValue(answer({ truncated: true, row_limit: 1000 }))
    const { result } = setup([csvSource()], ['TI-1'])

    await waitFor(() => expect(result.current.state.status).toBe('done'))

    expect(h.fetchData).toHaveBeenCalledTimes(1)
    expect(h.fetchData.mock.calls[0]![0]).toBe('src-1')
    expect(h.fetchData.mock.calls[0]![1]).toEqual({
      tagList: ['TI-1'],
      maxRows: 200_000,
      // Averaged per bucket, the same frame the server builds the BRONZE from.
      summaryDuration: '1m',
    })
    expect(result.current.state).toEqual({
      status: 'done',
      rowCount: 1,
      truncated: true,
      rowLimit: 1000,
      interval: '1m',
    })
    expect(store.get(dwCsvDatasetAtom).rows).toHaveLength(1)
    expect(store.get(dwCsvDatasetAtom).rows[0]!.timestamp).toBe(
      '2026-01-01 00:00:00',
    )
    expect(store.get(dwCsvFileNameAtom)).toBe('readings.csv')
  })

  it('asks only for tags that are columns of the file', async () => {
    const { result } = setup([csvSource()], ['TI-1', 'MANUAL-TAG'])

    await waitFor(() => expect(result.current.state.status).toBe('done'))

    expect(h.fetchData.mock.calls[0]![1]).toMatchObject({ tagList: ['TI-1'] })
  })

  it('reads as loading until the answer arrives, and shuts the Step-2 gate meanwhile', async () => {
    let finish!: (value: unknown) => void
    h.fetchData.mockReturnValue(new Promise(resolve => (finish = resolve)))
    // stale rows from an earlier selection, and a "done" fetch state
    store.set(dwCsvDatasetAtom, {
      tags: ['OLD'],
      rows: [{ timestamp: 't', cells: { OLD: { value: 1, status: 'Good' } } }],
    })
    store.set(dwFetchStateAtom, { status: 'done', progress: 100 })

    const { result } = setup([csvSource()], ['TI-1'])

    await waitFor(() => expect(result.current.state.status).toBe('loading'))
    expect(store.get(dwCsvDatasetAtom).rows).toEqual([])
    expect(store.get(dwFetchStateAtom).status).toBe('idle')

    await act(async () => finish(answer()))
    await waitFor(() => expect(result.current.state.status).toBe('done'))
  })

  it('reloads when the tag selection changes, not on every render', async () => {
    const { result } = setup([csvSource()], ['TI-1'])
    await waitFor(() => expect(result.current.state.status).toBe('done'))

    act(() => store.set(dwSelectedTagsAtom, ['TI-1', 'FI-2']))
    await waitFor(() => expect(h.fetchData).toHaveBeenCalledTimes(2))

    expect(h.fetchData.mock.calls[1]![1]).toMatchObject({
      tagList: ['TI-1', 'FI-2'],
    })
  })

  it('shows the server’s reason on failure, and retry asks again', async () => {
    h.fetchData.mockRejectedValueOnce(new Error('The file is gone.'))
    const { result } = setup([csvSource()], ['TI-1'])

    await waitFor(() => expect(result.current.state.status).toBe('error'))
    expect(result.current.state).toEqual({
      status: 'error',
      message: 'The file is gone.',
    })

    act(() => result.current.retry())
    await waitFor(() => expect(result.current.state.status).toBe('done'))
    expect(h.fetchData).toHaveBeenCalledTimes(2)
  })

  it.each([
    ['a PI source', [csvSource({ type: 'aveva', config: null })], ['TI-1']],
    ['a CSV source with no file', [csvSource({ config: {} })], ['TI-1']],
    ['two sources', [csvSource(), csvSource({ id: 'src-2' })], ['TI-1']],
    ['no tags selected', [csvSource()], []],
    ['only tags that are not in the file', [csvSource()], ['MANUAL-TAG']],
  ])('does nothing for %s', (_label, sources, tags) => {
    const { result } = setup(sources, tags)

    expect(result.current.state.status).toBe('idle')
    expect(h.fetchData).not.toHaveBeenCalled()
  })

  it('says whether it owns the rows', () => {
    expect(setup([csvSource()], []).result.current.active).toBe(true)
    expect(setup([csvSource({ config: {} })], []).result.current.active).toBe(
      false,
    )
  })
})

describe('useCsvSourceRows - server BRONZE (CSV-B3)', () => {
  it('asks for the BRONZE once the rows have loaded, fresh, for the same tags', async () => {
    const { result } = setup([csvSource()], ['TI-1', 'MANUAL-TAG'])

    expect(h.warm).not.toHaveBeenCalled()
    await waitFor(() => expect(result.current.state.status).toBe('done'))

    expect(h.warm).toHaveBeenCalledTimes(1)
    expect(h.warm).toHaveBeenCalledWith(['TI-1'], { fresh: true })
  })

  it('does not ask for it when the load failed', async () => {
    h.fetchData.mockRejectedValue(new Error('too many rows'))
    const { result } = setup([csvSource()], ['TI-1'])

    await waitFor(() => expect(result.current.state.status).toBe('error'))
    expect(h.warm).not.toHaveBeenCalled()
  })
})
