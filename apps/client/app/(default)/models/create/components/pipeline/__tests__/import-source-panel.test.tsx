import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ImportSourcePanel } from '../import-source-panel'
import type { UseModelImportResult } from '@/hooks/model/use-model-import'
import type { SavedDataSource } from '@/lib/mock-data-sources'
import type { ImportSetup } from '@/store/model-import'

/**
 * MODEL-IMPORT-005. Step 1 of the upload path, laid out like the Data Studio
 * fetch step: PI sources as cards, tags marked Input or Lab, then the time range
 * with Fetch Data under it.
 */

const SOURCES: SavedDataSource[] = [
  {
    id: 'pi-1',
    name: 'Plant PI',
    type: 'aveva',
    host: 'pi.example',
    username: 'reader',
    dbName: '',
    status: 'connected',
    lastUsed: '2026-11-20',
    createdBy: 'Ada Lovelace',
  },
  {
    id: 'sql-1',
    name: 'Lab SQL',
    type: 'sql',
    host: 'sql.example',
    username: 'reader',
    dbName: 'lab',
    status: 'connected',
    lastUsed: '2026-11-20',
    createdBy: 'Ada Lovelace',
  },
]

vi.mock('@/hooks/dataset/use-feature-presets', () => ({
  useFeaturePresets: () => ({
    presets: [],
    loading: false,
    error: null,
    loadDocument: vi.fn(),
  }),
}))
vi.mock('@/hooks/use-data-sources', () => ({
  useDataSources: () => ({ sources: SOURCES, loading: false }),
}))
vi.mock('@/hooks/model/use-import-tag-search', () => ({
  useImportTagSearch: () => ({
    tags: [
      { tag_name: 'TAG_A', description: 'Feed flow', unit: 't/h' },
      { tag_name: 'LAB_X', description: 'Lab purity', unit: '%' },
    ],
    hasMore: false,
    loading: false,
    error: null,
  }),
}))

const EMPTY: ImportSetup = {
  sourceId: '',
  featureTags: [],
  targetTag: '',
  start: '',
  end: '',
}

function imp(over: Partial<UseModelImportResult> = {}): UseModelImportResult {
  return {
    path: 'upload',
    setup: EMPTY,
    file: null,
    problem: 'Pick a data source.',
    busy: null,
    error: null,
    datasetReady: false,
    choosePath: vi.fn(),
    updateSetup: vi.fn(),
    uploadFile: vi.fn(),
    prepareDataset: vi.fn(),
    ...over,
  }
}

const PICKED: ImportSetup = {
  sourceId: 'pi-1',
  featureTags: ['TAG_A'],
  targetTag: 'LAB_X',
  start: '2026-11-01T00:00',
  end: '2026-11-02T23:59',
}

/** The row of the tag list holding `tag`. */
function tagRow(tag: string) {
  const list = screen.getByRole('group', { name: 'Matching tags' })
  const row = within(list).getByTitle(tag).closest('li')
  if (!row) throw new Error(`no row for ${tag}`)
  return within(row)
}

beforeEach(() => vi.clearAllMocks())

describe('ImportSourcePanel', () => {
  it('lists only PI sources, as selectable cards', () => {
    render(<ImportSourcePanel workspaceId="ws-1" imp={imp()} />)

    const group = screen.getByRole('radiogroup', { name: 'Data source' })
    expect(group).toHaveTextContent('Plant PI')
    expect(group).not.toHaveTextContent('Lab SQL')
    expect(screen.getByRole('radio')).toHaveAttribute('aria-checked', 'false')
  })

  it('picking a source starts its tags over', async () => {
    const i = imp()
    render(<ImportSourcePanel workspaceId="ws-1" imp={i} />)

    await userEvent.click(screen.getByRole('radio'))

    expect(i.updateSetup).toHaveBeenCalledWith({
      sourceId: 'pi-1',
      featureTags: [],
      targetTag: '',
    })
  })

  it('shows no tags or time range until a source is picked', () => {
    render(<ImportSourcePanel workspaceId="ws-1" imp={imp()} />)

    expect(
      screen.queryByRole('group', { name: 'Matching tags' }),
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: /Fetch Data/ }),
    ).not.toBeInTheDocument()
  })

  it('marks a tag as an input; the lab tag cannot also be one', async () => {
    const i = imp({
      setup: { ...EMPTY, sourceId: 'pi-1', targetTag: 'LAB_X' },
    })
    render(<ImportSourcePanel workspaceId="ws-1" imp={i} />)

    await userEvent.click(
      tagRow('TAG_A').getByRole('button', { name: 'Input' }),
    )
    expect(i.updateSetup).toHaveBeenCalledWith({ featureTags: ['TAG_A'] })

    expect(
      tagRow('LAB_X').getByRole('button', { name: 'Lab' }),
    ).toHaveAttribute('aria-pressed', 'true')
    expect(
      tagRow('LAB_X').getByRole('button', { name: 'Input' }),
    ).toBeDisabled()
  })

  it('numbers the inputs, in the order they will be given to the model', () => {
    render(
      <ImportSourcePanel
        workspaceId="ws-1"
        imp={imp({
          setup: { ...PICKED, featureTags: ['TAG_A', 'TAG_B'] },
          problem: null,
        })}
      />,
    )

    const items = within(
      screen.getByRole('list', { name: 'Inputs in order' }),
    ).getAllByRole('listitem')
    expect(items.map(li => li.textContent)).toEqual(['1.TAG_A', '2.TAG_B'])
  })

  it('keeps Fetch Data off and says why while the setup is incomplete', () => {
    render(
      <ImportSourcePanel
        workspaceId="ws-1"
        imp={imp({
          setup: { ...PICKED, start: '' },
          problem: 'Pick the start and end time.',
        })}
      />,
    )

    expect(screen.getByRole('button', { name: /Fetch Data/ })).toBeDisabled()
    expect(screen.getByText('Pick the start and end time.')).toBeInTheDocument()
  })

  it('fetches once the setup is complete', async () => {
    const i = imp({ setup: PICKED, problem: null })
    render(<ImportSourcePanel workspaceId="ws-1" imp={i} />)

    await userEvent.click(screen.getByRole('button', { name: /Fetch Data/ }))

    expect(i.prepareDataset).toHaveBeenCalledTimes(1)
  })

  it('after a fetch offers Re-fetch as a secondary action and says it is done', () => {
    render(
      <ImportSourcePanel
        workspaceId="ws-1"
        imp={imp({ setup: PICKED, problem: null, datasetReady: true })}
      />,
    )

    expect(screen.getByRole('button', { name: /Re-fetch/ })).toHaveAttribute(
      'data-variant',
      'outline',
    )
    expect(screen.getByRole('status')).toHaveTextContent('Data fetched')
  })

  it('shows the server reason when the fetch fails', () => {
    render(
      <ImportSourcePanel
        workspaceId="ws-1"
        imp={imp({
          setup: PICKED,
          problem: null,
          error: 'The source returned no rows for this range.',
        })}
      />,
    )

    expect(screen.getByRole('alert')).toHaveTextContent(
      'The source returned no rows for this range.',
    )
  })

  it('still shows an upload error before any source is picked', () => {
    render(
      <ImportSourcePanel
        workspaceId="ws-1"
        imp={imp({ error: 'Upload a .joblib or .pkl file.' })}
      />,
    )

    expect(screen.getByRole('alert')).toHaveTextContent(
      'Upload a .joblib or .pkl file.',
    )
  })

  it('uses the calendar picker for both ends of the range', () => {
    render(
      <ImportSourcePanel
        workspaceId="ws-1"
        imp={imp({ setup: PICKED, problem: null })}
      />,
    )

    expect(
      screen.getByRole('button', { name: 'Fetch window start' }),
    ).toHaveTextContent('2026-11-01')
    expect(
      screen.getByRole('button', { name: 'Fetch window end' }),
    ).toHaveTextContent('2026-11-02')
  })
})
