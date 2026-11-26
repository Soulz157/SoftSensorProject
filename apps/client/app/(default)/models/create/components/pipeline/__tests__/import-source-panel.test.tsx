import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ImportSourcePanel } from '../import-source-panel'
import type { UseModelImportResult } from '@/hooks/model/use-model-import'
import type { SavedDataSource } from '@/lib/mock-data-sources'
import type { ImportReference, ImportSetup } from '@/store/model-import'
import type { ModelImportInfo } from '@/services/model-import'

/**
 * MODEL-IMPORT-005/007. Step 1 of the upload path: the model file, the PI
 * source the deployed model reads live, and the reference file in place of
 * picking tags and fetching.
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

const resolution = vi.hoisted(() => ({
  value: {
    resolved: new Map(),
    notFound: [] as string[],
    loading: false,
    error: null as string | null,
    refetch: () => undefined,
  },
}))

vi.mock('@/hooks/use-data-sources', () => ({
  useDataSources: () => ({ sources: SOURCES, loading: false }),
}))
vi.mock('@/hooks/dataset/use-tag-resolution', () => ({
  useTagResolution: () => resolution.value,
}))
vi.mock('@/hooks/model/use-import-inspection', () => ({
  useImportInspection: () => ({ inspecting: false, timedOut: false }),
}))

const EMPTY: ImportSetup = { sourceId: '', featureTags: [], targetTag: '' }
const PICKED: ImportSetup = {
  sourceId: 'pi-1',
  featureTags: ['TAG_A', 'TAG_B'],
  targetTag: 'LAB_X',
}

const REFERENCE: ImportReference = {
  reference: {
    schemaVersion: 1,
    target: 'LAB_X',
    inputs: ['TAG_A', 'TAG_B'],
    metrics: { r2: 0.91, rmse: 0.42, mae: 0.31 },
    rows: [],
  },
  summary: {
    fileName: 'boiler-reference.json',
    inputs: ['TAG_A', 'TAG_B'],
    target: 'LAB_X',
    rowCount: 1200,
    labelledCount: 40,
    period: null,
    interval: null,
    featureCount: 0,
    rawTags: ['TAG_A', 'TAG_B'],
    rangeCount: 0,
    metrics: { r2: 0.91, rmse: 0.42, mae: 0.31 },
  },
}

function imp(over: Partial<UseModelImportResult> = {}): UseModelImportResult {
  return {
    path: 'upload',
    setup: EMPTY,
    file: null,
    reference: null,
    problem: 'Pick a data source.',
    busy: null,
    error: null,
    datasetReady: false,
    choosePath: vi.fn(),
    updateSetup: vi.fn(),
    uploadFile: vi.fn(),
    loadReference: vi.fn(),
    applyForm: vi.fn().mockReturnValue(true),
    prepareDataset: vi.fn(),
    ...over,
  }
}

function inspected(names: string[]): ModelImportInfo {
  return {
    id: 'imp-1',
    fileName: 'model.joblib',
    sizeBytes: 1024,
    checksum: 'c',
    status: 'UPLOADED',
    validation: null,
    approvedAt: null,
    inspection: {
      status: 'DONE',
      inputNames: names,
      inputCount: names.length,
      error: null,
    },
    createdAt: '2026-11-26T00:00:00Z',
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  resolution.value = {
    ...resolution.value,
    resolved: new Map(),
    notFound: [],
    error: null,
  }
})

describe('ImportSourcePanel', () => {
  it('lists only PI sources, as selectable cards', () => {
    render(<ImportSourcePanel imp={imp()} />)

    const group = screen.getByRole('radiogroup', { name: 'Data source' })
    expect(group).toHaveTextContent('Plant PI')
    expect(group).not.toHaveTextContent('Lab SQL')
  })

  it('picking a source keeps the reference file’s tags', async () => {
    const i = imp()
    render(<ImportSourcePanel imp={i} />)

    await userEvent.click(screen.getByRole('radio'))

    expect(i.updateSetup).toHaveBeenCalledWith({ sourceId: 'pi-1' })
  })

  it('has no tag picker, time range or Fetch Data', () => {
    render(
      <ImportSourcePanel imp={imp({ setup: PICKED, reference: REFERENCE })} />,
    )

    expect(screen.queryByRole('button', { name: /Fetch Data/ })).toBeNull()
    expect(screen.queryByText(/Time range/)).toBeNull()
    expect(screen.queryByRole('group', { name: 'Matching tags' })).toBeNull()
  })

  it('reads a picked reference file', async () => {
    const i = imp({
      setup: { ...EMPTY, sourceId: 'pi-1' },
      problem: 'Choose the model’s reference file (.json).',
    })
    render(<ImportSourcePanel imp={i} />)

    const json = new File(['{}'], 'ref.json', { type: 'application/json' })
    await userEvent.upload(screen.getByLabelText('Reference file'), json)

    expect(i.loadReference).toHaveBeenCalledWith(json)
    expect(
      screen.getByRole('button', { name: /Use reference file/ }),
    ).toBeDisabled()
  })

  it('summarises the file and uses it once everything fits', async () => {
    const i = imp({
      setup: PICKED,
      reference: REFERENCE,
      problem: null,
      file: inspected(['TAG_B', 'TAG_A']),
    })
    render(<ImportSourcePanel imp={i} />)

    expect(screen.getByText('boiler-reference.json')).toBeInTheDocument()
    expect(
      screen.getByText(/1,200 \(40 with a lab value\)/),
    ).toBeInTheDocument()
    expect(screen.getByText(/R2 0\.9100/)).toBeInTheDocument()

    await userEvent.click(
      screen.getByRole('button', { name: /Use reference file/ }),
    )
    expect(i.prepareDataset).toHaveBeenCalledTimes(1)
  })

  it('shows the evaluation period that will be read from PI', () => {
    render(
      <ImportSourcePanel
        imp={imp({
          setup: PICKED,
          problem: null,
          reference: {
            ...REFERENCE,
            summary: {
              ...REFERENCE.summary,
              rowCount: null,
              labelledCount: null,
              period: {
                start: '2026-09-01T00:00:00',
                end: '2026-10-01T00:00:00',
              },
              interval: '5m',
            },
          },
        })}
      />,
    )
    expect(
      screen.getByText(/2026-09-01 00:00 to 2026-10-01 00:00/),
    ).toHaveTextContent('every 5m')
    expect(
      screen.getByText('Read from this data source when you use the file.'),
    ).toBeInTheDocument()
  })

  it('offers the same fields on the page when there is no reference file', async () => {
    const i = imp({
      setup: { ...EMPTY, sourceId: 'pi-1' },
      file: inspected(['TAG_A', 'TAG_B']),
    })
    render(<ImportSourcePanel imp={i} />)

    await userEvent.click(
      screen.getByRole('button', { name: /No reference file\? Fill in/ }),
    )
    const group = screen.getByRole('group', {
      name: 'Fill in instead of a file',
    })
    // Inputs come from the model file; nothing to type.
    expect(group).toHaveTextContent('TAG_A, TAG_B')
    expect(group).toHaveTextContent('Read from the model file.')
    // Not usable until the lab tag and the period are given.
    expect(
      screen.getByRole('button', { name: 'Use these values' }),
    ).toBeDisabled()
    await userEvent.type(screen.getByLabelText(/Lab tag/), 'LAB_X')
    expect(
      screen.getByRole('button', { name: 'Use these values' }),
    ).toBeDisabled()
  })

  it('refuses inputs the model file does not take', () => {
    render(
      <ImportSourcePanel
        imp={imp({
          setup: PICKED,
          reference: REFERENCE,
          problem: null,
          file: inspected(['TAG_A', 'TAG_C']),
        })}
      />,
    )

    expect(screen.getByRole('alert')).toHaveTextContent(
      'the model needs TAG_C; the model does not use TAG_B',
    )
    expect(
      screen.getByRole('button', { name: /Use reference file/ }),
    ).toBeDisabled()
  })

  it('refuses tags the source does not have, since the model reads them live', () => {
    resolution.value = { ...resolution.value, notFound: ['LAB_X'] }
    render(
      <ImportSourcePanel
        imp={imp({ setup: PICKED, reference: REFERENCE, problem: null })}
      />,
    )

    expect(screen.getByRole('alert')).toHaveTextContent(
      'Not found on this data source: LAB_X',
    )
    expect(
      screen.getByRole('button', { name: /Use reference file/ }),
    ).toBeDisabled()
  })

  it('refuses a tag the source spells with different letter case', () => {
    resolution.value = {
      ...resolution.value,
      resolved: new Map([['TAG_A', { actualName: 'tag_a' }]]),
    } as typeof resolution.value
    render(
      <ImportSourcePanel
        imp={imp({ setup: PICKED, reference: REFERENCE, problem: null })}
      />,
    )

    expect(screen.getByRole('alert')).toHaveTextContent(
      'Spelled differently on this data source: TAG_A (PI: tag_a)',
    )
    expect(
      screen.getByRole('button', { name: /Use reference file/ }),
    ).toBeDisabled()
  })

  it('after it is used, says so and offers it again as a secondary action', () => {
    render(
      <ImportSourcePanel
        imp={imp({
          setup: PICKED,
          reference: REFERENCE,
          problem: null,
          datasetReady: true,
        })}
      />,
    )

    expect(screen.getByRole('button', { name: /Use again/ })).toHaveAttribute(
      'data-variant',
      'outline',
    )
    expect(screen.getByRole('status')).toHaveTextContent('Reference data saved')
  })

  it('still shows an upload error before any source is picked', () => {
    render(
      <ImportSourcePanel
        imp={imp({ error: 'Upload a .joblib or .pkl file.' })}
      />,
    )

    expect(screen.getByRole('alert')).toHaveTextContent(
      'Upload a .joblib or .pkl file.',
    )
  })
})
