import { describe, it, expect, beforeEach } from 'vitest'
import { renderHook } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import { useDatasetTagTable } from '../dataset/use-dataset-tag-table'
import { dwSelectedSourcesAtom } from '@/store/dataset-studio'
import type { SavedDataSource } from '@/lib/mock-data-sources'
import type { UseDatasetPipelineNavResult } from '../dataset/use-dataset-pipeline-nav'

let store: ReturnType<typeof createStore>

beforeEach(() => {
  store = createStore()
})

const PI_SOURCE: SavedDataSource = {
  // A real (non-demo) id: getSourceTagCatalog has no catalog for it, so its
  // rows can only come from real PI metadata.
  id: 'b7f1c0de-0000-4000-8000-000000000001',
  name: 'Plant PI',
  type: 'aveva',
  host: 'pi.example',
  username: 'u',
  dbName: '',
  status: 'connected',
  lastUsed: '2026-07-30',
  createdBy: 'test',
}

/** Only the fields the row builder reads. */
const nav = {
  removedTags: [],
  editedTags: {},
  insertedTags: [],
  tagConstants: {},
  setTagConstant: () => {},
  removeTag: () => {},
  removeInsertedTag: () => {},
  insertTag: () => {},
  setEditedTag: () => {},
} as unknown as UseDatasetPipelineNavResult

function render(tagsBySource?: Map<string, string[]>) {
  return renderHook(() => useDatasetTagTable(nav, tagsBySource), {
    wrapper: ({ children }) => <Provider store={store}>{children}</Provider>,
  })
}

describe('useDatasetTagTable row source', () => {
  it('uses real PI tag names so originalName matches the metadata map keys', () => {
    store.set(dwSelectedSourcesAtom, [PI_SOURCE])
    const piTags = ['AI-108F.PV', 'TI-204.PV']

    const { result } = render(new Map([[PI_SOURCE.id, piTags]]))

    expect(result.current.rows.map(r => r.originalName)).toEqual(piTags)
    // The exact lookup the table performs: metaByTag.get(row.originalName)
    const metaKeys = new Set(piTags)
    expect(result.current.rows.every(r => metaKeys.has(r.originalName))).toBe(
      true,
    )
    expect(result.current.rows[0]?.dataSource).toBe('Plant PI')
  })

  it('shows no rows (never invented names) before PI metadata arrives', () => {
    store.set(dwSelectedSourcesAtom, [PI_SOURCE])

    const { result } = render() // no metadata yet

    expect(result.current.rows).toEqual([])
  })

  it('shows no rows when a source returned no PI tags', () => {
    store.set(dwSelectedSourcesAtom, [PI_SOURCE])

    const { result } = render(new Map([[PI_SOURCE.id, []]]))

    expect(result.current.rows).toEqual([])
  })

  it('a CSV source with a file lists the columns the server read from it', () => {
    store.set(dwSelectedSourcesAtom, [
      {
        ...PI_SOURCE,
        id: 'b7f1c0de-0000-4000-8000-000000000003',
        name: 'Lab file',
        type: 'csv',
        config: { columns: ['TI-1', 'FI-2'], rowCount: 10 },
      },
    ])

    const { result } = render()

    expect(result.current.rows.map(r => r.originalName)).toEqual([
      'TI-1',
      'FI-2',
    ])
    expect(result.current.rows[0]).toMatchObject({
      dataSource: 'Lab file',
      status: 'good',
    })
  })

  it('regression: a CSV connection no longer shows "<name>_signal_N" tags', () => {
    // The tags users saw for a CSV data source: three made-up names that no
    // fetch could return, because the connection never stored its file.
    store.set(dwSelectedSourcesAtom, [
      {
        ...PI_SOURCE,
        id: 'b7f1c0de-0000-4000-8000-000000000002',
        name: 'CSVDATASET',
        type: 'csv',
      },
    ])

    const { result } = render()

    expect(result.current.rows).toEqual([])
  })

  it('leaves the demo seed source on its hand-authored catalogue', () => {
    store.set(dwSelectedSourcesAtom, [{ ...PI_SOURCE, id: 'ds-1' }])

    const { result } = render()

    expect(result.current.rows.map(r => r.originalName)).toContain('TI-101')
  })
})
