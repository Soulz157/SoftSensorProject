import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, within } from '@testing-library/react'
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
const PRESET_DOC = vi.hoisted(() => ({
  schema_version: 2,
  preset_id: 's-202-no1',
  unit: 'S-202',
  config_no: 1,
  name: 'S-202 No.1',
  plant: '',
  sampling_point: '',
  target_y: 'other.lab',
  features: [
    {
      type: 'equation' as const,
      name: 'Total_gas_feed_flow',
      formula: 'FI001.PV+FI003.PV',
      description: '',
      range: '',
      range_parsed: null,
      relation: '',
      required_base_tags: ['FI001.PV', 'FI003.PV'],
      parse_warnings: [],
    },
  ],
  required_base_tags: [],
  incomplete: false,
}))
vi.mock('@/hooks/model/use-import-formula-suggestions', () => ({
  useImportFormulaSuggestions: () => ({
    saved: [],
    presets: [],
    workbooks: [
      {
        id: 'wb-1',
        fileName: 'ROC Soft Sensor 2026-HOT.xlsx',
        createdAt: '2026-11-27T00:00:00Z',
        summaries: [
          {
            id: 'p-1',
            presetId: 's-202-no1',
            unit: 'S-202',
            configNo: 1,
            name: 'S-202 No.1',
            samplingPoint: null,
            targetY: 'other.lab',
            objectKey: 'k',
            equationCount: 1,
            rawTagCount: 0,
            requiredBaseTags: [],
            incomplete: false,
          },
          {
            id: 'p-2',
            presetId: 's-202-no2',
            unit: 'S-202',
            configNo: 2,
            name: 'S-202 No.2',
            samplingPoint: null,
            targetY: 'empty.lab',
            objectKey: 'k2',
            equationCount: 0,
            rawTagCount: 0,
            requiredBaseTags: [],
            incomplete: true,
          },
        ],
      },
    ],
    allPresets: [
      { id: 'p-1', workbook: 'ROC Soft Sensor 2026-HOT.xlsx', doc: PRESET_DOC },
    ],
    loading: false,
    save: vi.fn().mockResolvedValue(null),
  }),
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
    setFormulas: vi.fn().mockReturnValue(true),
    pendingPeriod: null,
    applyCheckPeriod: vi.fn().mockReturnValue(true),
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

  it('MODEL-IMPORT-018: an input that is a description, not a PI tag, asks for its formula', async () => {
    const name = 'Total feed to headers (FI001+FI003)'
    const reference: ImportReference = {
      ...REFERENCE,
      reference: { ...REFERENCE.reference, inputs: ['TAG_A', name] },
      summary: {
        ...REFERENCE.summary,
        inputs: ['TAG_A', name],
        rawTags: ['TAG_A', name],
      },
    }
    resolution.value = { ...resolution.value, notFound: [name] }
    const setFormulas = vi.fn().mockReturnValue(true)
    render(
      <ImportSourcePanel
        imp={imp({ setup: PICKED, reference, problem: null, setFormulas })}
        workspaceId="ws-1"
      />,
    )

    const group = screen.getByRole('region', { name: 'Calculated inputs' })
    expect(group).toHaveTextContent(name)
    // Not reported as a missing PI tag: it is asked for as a formula.
    expect(screen.queryByText(/Not found on this data source/)).toBeNull()
    expect(
      screen.getByRole('button', { name: /Use reference file/ }),
    ).toBeDisabled()

    await userEvent.type(screen.getByLabelText(name), 'FI001.PV + FI003.PV')
    expect(
      within(screen.getByRole('list', { name: 'Tags it reads' }))
        .getAllByRole('listitem')
        .map(li => li.textContent),
    ).toEqual(['FI001.PV', 'FI003.PV'])
    await userEvent.click(
      screen.getByRole('button', { name: 'Apply formulas' }),
    )
    expect(setFormulas).toHaveBeenCalledWith([
      { name, expr: 'FI001.PV + FI003.PV', tags: ['FI001.PV', 'FI003.PV'] },
    ])
  })

  it('MODEL-IMPORT-018: the base of an engineered input that is not a PI tag asks for a formula; a missing PI point is still "not found"', () => {
    const base = 'Total gas feed flow'
    const reference: ImportReference = {
      ...REFERENCE,
      reference: {
        ...REFERENCE.reference,
        inputs: ['TAG_A', `${base}_rmean24h`],
        features: [
          {
            kind: 'rolling',
            tag: base,
            window: 24,
            agg: 'mean',
            output: `${base}_rmean24h`,
          },
        ],
      },
      summary: {
        ...REFERENCE.summary,
        inputs: ['TAG_A', `${base}_rmean24h`],
        rawTags: [base, 'FI009.PV', 'TAG_A'],
        featureCount: 1,
      },
    }
    resolution.value = { ...resolution.value, notFound: [base, 'FI009.PV'] }
    render(
      <ImportSourcePanel
        imp={imp({ setup: PICKED, reference, problem: null })}
        workspaceId="ws-1"
      />,
    )
    const group = screen.getByRole('region', { name: 'Calculated inputs' })
    expect(group).toHaveTextContent(base)
    expect(group).toHaveTextContent(`Base of ${base}_rmean24h`)
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Not found on this data source: FI009.PV.',
    )
  })

  it('MODEL-IMPORT-019: fills a calculated input from a Feature Preset, no typing', async () => {
    const base = 'Total gas feed flow'
    const reference: ImportReference = {
      ...REFERENCE,
      reference: {
        ...REFERENCE.reference,
        inputs: ['TAG_A', `${base}_rmean24h`],
        features: [
          {
            kind: 'rolling',
            tag: base,
            window: 24,
            agg: 'mean',
            output: `${base}_rmean24h`,
          },
        ],
      },
      summary: {
        ...REFERENCE.summary,
        inputs: ['TAG_A', `${base}_rmean24h`],
        rawTags: [base, 'TAG_A'],
        featureCount: 1,
      },
    }
    resolution.value = { ...resolution.value, notFound: [base] }
    const setFormulas = vi.fn().mockReturnValue(true)
    render(
      <ImportSourcePanel
        imp={imp({ setup: PICKED, reference, problem: null, setFormulas })}
        workspaceId="ws-1"
      />,
    )
    // Workbook, Unit and Configuration open on the first usable preset, as
    // the Feature Preset Manager lays them out.
    expect(
      screen.getByRole('combobox', { name: 'Configuration' }),
    ).toHaveTextContent('No.1 — other.lab')
    expect(
      screen.getByText(
        '1 of 1 inputs match an equation in this configuration.',
      ),
    ).toBeInTheDocument()
    await userEvent.click(
      screen.getByRole('button', { name: 'Fill matching inputs' }),
    )
    expect(screen.getByLabelText(base)).toHaveValue('FI001.PV+FI003.PV')
    expect(screen.getByText('From preset')).toBeInTheDocument()
    expect(
      screen.getByText(/"Total_gas_feed_flow" in S-202 · No\.1 — other\.lab/),
    ).toBeInTheDocument()
    await userEvent.click(
      screen.getByRole('button', { name: 'Apply formulas' }),
    )
    expect(setFormulas).toHaveBeenCalledWith([
      { name: base, expr: 'FI001.PV+FI003.PV', tags: ['FI001.PV', 'FI003.PV'] },
    ])
  })

  it('MODEL-IMPORT-019: picks one preset equation for a row', async () => {
    const name = 'Feed total'
    const reference: ImportReference = {
      ...REFERENCE,
      reference: { ...REFERENCE.reference, inputs: ['TAG_A', name] },
      summary: {
        ...REFERENCE.summary,
        inputs: ['TAG_A', name],
        rawTags: ['TAG_A', name],
      },
    }
    resolution.value = { ...resolution.value, notFound: [name] }
    render(
      <ImportSourcePanel
        imp={imp({ setup: PICKED, reference, problem: null })}
        workspaceId="ws-1"
      />,
    )
    await userEvent.click(
      screen.getByRole('combobox', { name: `Pick an equation for ${name}` }),
    )
    await userEvent.click(
      screen.getByRole('option', { name: /Total_gas_feed_flow/ }),
    )
    expect(screen.getByLabelText(name)).toHaveValue('FI001.PV+FI003.PV')
  })

  it('states the scikit-learn version a model must be saved with', () => {
    render(<ImportSourcePanel imp={imp()} />)
    const note = screen.getByRole('note', { name: 'Required library versions' })
    expect(note).toHaveTextContent('Save the model with scikit-learn 1.9.0')
    expect(note).toHaveTextContent('xgboost 3.3.0')
  })

  it('MODEL-IMPORT-023: a file with no period asks for the check period, for testing the model', () => {
    render(
      <ImportSourcePanel
        imp={imp({
          setup: PICKED,
          problem: null,
          pendingPeriod: {
            text: '{}',
            fileName: 'mlss.json',
            target: 's3303mlss.lab',
            inputCount: 43,
            interval: null,
          },
        })}
      />,
    )
    const section = screen.getByRole('region', { name: 'Check period' })
    expect(section).toHaveTextContent('mlss.json gives no evaluation period')
    expect(section).toHaveTextContent('test the model')
    expect(section).toHaveTextContent('used for the check only')
    expect(
      screen.getByRole('button', { name: 'Use this period' }),
    ).toBeDisabled()
  })
})
