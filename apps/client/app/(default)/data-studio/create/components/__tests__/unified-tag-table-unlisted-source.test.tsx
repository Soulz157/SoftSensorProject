import { describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import type { UseDatasetPipelineNavResult } from '@/hooks/dataset/use-dataset-pipeline-nav'
import type { SavedDataSource } from '@/lib/mock-data-sources'
import { dwSelectedSourcesAtom } from '@/store/dataset-studio'

/**
 * A selected source this step cannot read (CSV / SQL / REST) used to show three
 * made-up "<name>_signal_N" tags. It now shows none, and the table says why.
 */

vi.mock('@/hooks/dataset/use-dataset-tag-search', () => ({
  MAX_NAMES: 50,
  useDatasetTagSearch: () => ({
    mode: 'wildcard',
    metaByTag: new Map(),
    tagsBySource: new Map(),
    notFound: [],
    droppedNames: 0,
    truncatedPatterns: [],
    emptyPatterns: [],
    droppedPatterns: [],
    hasNextBySource: new Map(),
    pageBySource: new Map(),
    goto: vi.fn(),
    refetch: vi.fn(),
    loading: false,
    error: null,
  }),
}))

vi.mock('@/hooks/dataset/use-dataset-tag-table', () => ({
  useDatasetTagTable: () => ({
    rows: [],
    deleteRow: vi.fn(),
    renameRow: vi.fn(),
    addRow: vi.fn(() => 'new'),
    uploadCompare: vi.fn(),
    isConstantEditable: () => false,
    getConstant: () => undefined,
    setConstant: vi.fn(),
  }),
}))

vi.mock('@/hooks/use-sdta-preset', () => ({
  useStageSdtaPreset: () => vi.fn(),
}))
vi.mock('../source-configs/source-picker-sheet', () => ({
  SourcePickerSheet: () => null,
}))
vi.mock('../preset-apply-modal', () => ({ PresetApplyManager: () => null }))

import { UnifiedTagTable } from '../unified-tag-table'

const nav = {
  featureConfigs: [],
  selectedTags: [],
  setSelectedTags: vi.fn(),
  selectedColumns: null,
  setSelectedColumns: vi.fn(),
  setFeatureConfigs: vi.fn(),
  setHasInvalidTags: vi.fn(),
} as unknown as UseDatasetPipelineNavResult

const source = (
  type: SavedDataSource['type'],
  name: string,
): SavedDataSource => ({
  id: `b7f1c0de-0000-4000-8000-00000000000${type.length}`,
  name,
  type,
  host: '',
  username: '',
  dbName: '',
  status: 'connected',
  lastUsed: '2026-11-19',
  createdBy: 'test',
})

function renderWith(sources: SavedDataSource[]) {
  const store = createStore()
  store.set(dwSelectedSourcesAtom, sources)
  render(
    <Provider store={store}>
      <UnifiedTagTable nav={nav} />
    </Provider>,
  )
}

describe('UnifiedTagTable — sources that cannot list tags', () => {
  it('names a CSV connection and points to Upload CSV', () => {
    renderWith([source('csv', 'CSVDATASET')])

    expect(screen.getByText("can't list tags here yet")).toBeInTheDocument()
    expect(screen.getByText('CSVDATASET')).toBeInTheDocument()
    expect(screen.getByText(/use Upload CSV above/)).toBeInTheDocument()
  })

  it('a CSV source that holds a file lists its tags, so only the rows caveat shows', () => {
    renderWith([
      {
        ...source('csv', 'CSVDATASET'),
        config: { columns: ['TI-1', 'FI-2'], rowCount: 10 },
      },
    ])

    expect(screen.queryByText(/can't list tags here yet/)).toBeNull()
    expect(
      screen.getByText(/its rows are read in the next step/),
    ).toBeInTheDocument()
  })

  it('says nothing for a PI source', () => {
    renderWith([source('aveva', 'Plant PI')])

    expect(screen.queryByText(/can't list tags here yet/)).toBeNull()
    expect(screen.queryByText(/its rows are read in the next step/)).toBeNull()
  })
})
