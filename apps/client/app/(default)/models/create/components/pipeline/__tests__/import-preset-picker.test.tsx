import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ImportPresetPicker } from '../import-preset-picker'
import type { UseModelImportResult } from '@/hooks/model/use-model-import'
import type { PresetDocument, PresetSummary } from '@/lib/feature-preset'
import type { PresetUpload } from '@/services/feature-preset'
import { toast } from 'sonner'

/**
 * MODEL-IMPORT-005. A feature preset fills the upload path's tags: its raw tags
 * become the inputs (in its order) and its lab tag the target. Engineered
 * features are not computed for an uploaded model, and the dialog says so.
 */

const presetsHook = vi.hoisted(() => ({
  value: {
    presets: [] as PresetSummary[],
    currentImport: null as null | {
      id: string
      fileName: string
      sheetCount: number
      skippedSheets: string[]
      sdtaKey: string | null
      createdAt: string
    },
    uploads: [] as PresetUpload[],
    loading: false,
    importing: false,
    error: null as string | null,
    importWorkbook: vi.fn(),
    selectImport: vi.fn(),
    loadDocument: vi.fn(),
  },
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('@/hooks/dataset/use-feature-presets', () => ({
  useFeaturePresets: () => presetsHook.value,
}))

const SUMMARY = {
  id: 'preset-1',
  presetId: 'p-1',
  unit: 'U1',
  configNo: 1,
  name: 'Boiler purity',
  samplingPoint: null,
  targetY: 'PURITY.lab',
  objectKey: 'k',
  equationCount: 1,
  rawTagCount: 2,
  requiredBaseTags: ['FLOW_1', 'TEMP_2'],
  incomplete: false,
} satisfies PresetSummary

const DOC: PresetDocument = {
  schema_version: 2,
  preset_id: 'p-1',
  unit: 'U1',
  config_no: 1,
  name: 'Boiler purity',
  plant: 'P',
  sampling_point: 'S',
  target_y: 'PURITY.lab',
  features: [
    {
      type: 'raw_tag',
      name: 'FLOW_1',
      formula: null,
      description: '',
      range: '',
      range_parsed: null,
      relation: '',
      required_base_tags: ['FLOW_1'],
      parse_warnings: [],
    },
    {
      type: 'equation',
      name: 'RATIO',
      formula: 'FLOW_1 / TEMP_2',
      description: '',
      range: '',
      range_parsed: null,
      relation: '',
      required_base_tags: ['FLOW_1', 'TEMP_2'],
      parse_warnings: [],
    },
  ],
  required_base_tags: ['FLOW_1', 'TEMP_2'],
  incomplete: false,
}

function imp(over: Partial<UseModelImportResult['setup']> = {}) {
  return {
    setup: {
      sourceId: 'pi-1',
      featureTags: [],
      targetTag: '',
      start: '',
      end: '',
      ...over,
    },
    updateSetup: vi.fn(),
  } as unknown as UseModelImportResult
}

async function openAndPick() {
  await userEvent.click(
    screen.getByRole('button', { name: /Use a feature preset/ }),
  )
  const dialog = await screen.findByRole('dialog')
  await userEvent.click(within(dialog).getByRole('combobox', { name: 'Unit' }))
  await userEvent.click(await screen.findByRole('option', { name: 'U1' }))
  await userEvent.click(
    within(dialog).getByRole('combobox', { name: 'Config' }),
  )
  await userEvent.click(
    await screen.findByRole('option', { name: /No\.1 — PURITY\.lab/ }),
  )
  return dialog
}

const UPLOADS: PresetUpload[] = [
  {
    id: 'imp-new',
    fileName: 'soft-sensor-v2.xlsx',
    sheetCount: 3,
    presetCount: 4,
    hasSdta: false,
    createdAt: '2026-11-25T08:00:00.000Z',
    isLatest: true,
  },
  {
    id: 'imp-old',
    fileName: 'soft-sensor-v1.xlsx',
    sheetCount: 3,
    presetCount: 3,
    hasSdta: false,
    createdAt: '2026-11-01T08:00:00.000Z',
    isLatest: false,
  },
]

beforeEach(() => {
  vi.clearAllMocks()
  presetsHook.value = {
    presets: [SUMMARY],
    currentImport: {
      id: 'imp-new',
      fileName: 'soft-sensor-v2.xlsx',
      sheetCount: 3,
      skippedSheets: [],
      sdtaKey: null,
      createdAt: '2026-11-25T08:00:00.000Z',
    },
    uploads: UPLOADS,
    loading: false,
    importing: false,
    error: null,
    importWorkbook: vi.fn().mockResolvedValue([SUMMARY]),
    selectImport: vi.fn().mockResolvedValue([SUMMARY]),
    loadDocument: vi.fn().mockResolvedValue(DOC),
  }
})

describe('ImportPresetPicker', () => {
  it('previews the raw tags in preset order and the lab tag', async () => {
    render(<ImportPresetPicker workspaceId="ws-1" imp={imp()} />)

    const dialog = await openAndPick()

    const preview = await within(dialog).findByLabelText('Preset preview')
    expect(preview).toHaveTextContent('Inputs (2)')
    expect(preview).toHaveTextContent('FLOW_1')
    expect(preview).toHaveTextContent('TEMP_2')
    expect(preview).toHaveTextContent('PURITY.lab')
    expect(presetsHook.value.loadDocument).toHaveBeenCalledWith('preset-1')
  })

  it('says engineered features are not computed for an uploaded model', async () => {
    render(<ImportPresetPicker workspaceId="ws-1" imp={imp()} />)

    const dialog = await openAndPick()

    expect(
      await within(dialog).findByText(/1 engineered feature/),
    ).toHaveTextContent(/not computed/)
  })

  it('applies the inputs and the lab tag in one go', async () => {
    const i = imp()
    render(<ImportPresetPicker workspaceId="ws-1" imp={i} />)

    const dialog = await openAndPick()
    await within(dialog).findByLabelText('Preset preview')
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Use these tags' }),
    )

    expect(i.updateSetup).toHaveBeenCalledWith({
      featureTags: ['FLOW_1', 'TEMP_2'],
      targetTag: 'PURITY.lab',
    })
  })

  it('warns that it replaces what was picked, when something was', async () => {
    render(
      <ImportPresetPicker
        workspaceId="ws-1"
        imp={imp({ featureTags: ['OLD'] })}
      />,
    )

    await userEvent.click(
      screen.getByRole('button', { name: /Use a feature preset/ }),
    )

    expect(
      await screen.findByText('Replaces the tags picked so far.'),
    ).toBeInTheDocument()
  })

  it('says so when the workspace has no preset', async () => {
    presetsHook.value = { ...presetsHook.value, presets: [] }
    render(<ImportPresetPicker workspaceId="ws-1" imp={imp()} />)

    await userEvent.click(
      screen.getByRole('button', { name: /Use a feature preset/ }),
    )

    expect(
      await screen.findByText(
        /No feature preset in this workspace yet\. Upload a workbook above/,
      ),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: 'Use these tags' }),
    ).toBeDisabled()
  })

  it('shows why a preset could not be loaded, and applies nothing', async () => {
    presetsHook.value.loadDocument = vi
      .fn()
      .mockRejectedValue(new Error('Preset object is missing.'))
    const i = imp()
    render(<ImportPresetPicker workspaceId="ws-1" imp={i} />)

    const dialog = await openAndPick()

    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      'Preset object is missing.',
    )
    expect(
      within(dialog).getByRole('button', { name: 'Use these tags' }),
    ).toBeDisabled()
  })
})

describe('ImportPresetPicker — workbooks, as in the Feature Preset Manager', () => {
  async function openDialog() {
    await userEvent.click(
      screen.getByRole('button', { name: /Use a feature preset/ }),
    )
    return screen.findByRole('dialog')
  }

  it('shows the workbook the presets come from, and offers an upload', async () => {
    render(<ImportPresetPicker workspaceId="ws-1" imp={imp()} />)

    const dialog = await openDialog()

    expect(dialog).toHaveTextContent('soft-sensor-v2.xlsx')
    expect(
      within(dialog).getByRole('button', { name: /Upload workbook/ }),
    ).toBeInTheDocument()
  })

  it('uploads a workbook and lands on its first complete preset', async () => {
    const { container } = render(
      <ImportPresetPicker workspaceId="ws-1" imp={imp()} />,
    )
    await openDialog()
    const input = document.querySelector(
      'input[type="file"][accept=".xlsx,.xlsm"]',
    ) as HTMLInputElement
    expect(input).not.toBeNull()
    expect(container).toBeTruthy()

    await userEvent.upload(
      input,
      new File(['x'], 'soft-sensor-v3.xlsx', {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      }),
    )

    expect(presetsHook.value.importWorkbook).toHaveBeenCalledTimes(1)
    expect(toast.success).toHaveBeenCalledWith(
      'Imported 1 preset(s) from soft-sensor-v3.xlsx',
    )
    expect(presetsHook.value.loadDocument).toHaveBeenCalledWith('preset-1')
    expect(await screen.findByLabelText('Preset preview')).toHaveTextContent(
      'PURITY.lab',
    )
  })

  it('reports a workbook that could not be imported', async () => {
    presetsHook.value.importWorkbook = vi
      .fn()
      .mockRejectedValue(new Error('No sheet has a No | Y | X header.'))
    render(<ImportPresetPicker workspaceId="ws-1" imp={imp()} />)
    await openDialog()
    const input = document.querySelector(
      'input[type="file"][accept=".xlsx,.xlsm"]',
    ) as HTMLInputElement

    await userEvent.upload(input, new File(['x'], 'bad.xlsx'))

    expect(toast.error).toHaveBeenCalledWith(
      'No sheet has a No | Y | X header.',
    )
  })

  it("switches to another of the user's workbooks", async () => {
    render(<ImportPresetPicker workspaceId="ws-1" imp={imp()} />)
    const dialog = await openDialog()

    await userEvent.click(
      within(dialog).getByRole('combobox', { name: 'Your workbook' }),
    )
    await userEvent.click(
      await screen.findByRole('option', { name: /soft-sensor-v1\.xlsx/ }),
    )

    expect(presetsHook.value.selectImport).toHaveBeenCalledWith('imp-old')
  })

  it('still offers the upload when the workspace has no preset yet', async () => {
    presetsHook.value = {
      ...presetsHook.value,
      presets: [],
      currentImport: null,
      uploads: [],
    }
    render(<ImportPresetPicker workspaceId="ws-1" imp={imp()} />)

    const dialog = await openDialog()

    expect(
      within(dialog).getByRole('button', { name: /Upload workbook/ }),
    ).toBeInTheDocument()
  })
})
