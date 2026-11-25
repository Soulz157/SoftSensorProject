import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ImportInputsSection } from '../import-inputs-section'
import type { UseModelImportResult } from '@/hooks/model/use-model-import'
import type { InputKnowledge } from '@/lib/model-import-setup'
import type { ImportSetup } from '@/store/model-import'

/**
 * MODEL-IMPORT-005. Whether the user has an order to get right depends on what
 * the uploaded file recorded:
 * - names: listed and matched against the source, picked automatically, no
 *   order to set (the platform uses the model's own);
 * - a count only: the user's order IS the model's order — reorder and paste;
 * - nothing known: the same controls, with the honest caveat.
 */

const resolution = vi.hoisted(() => ({
  value: {
    resolved: new Map<string, { actualName: string | null }>(),
    notFound: [] as string[],
    loading: false,
    error: null as string | null,
    refetch: () => {},
  },
}))
vi.mock('@/hooks/dataset/use-tag-resolution', () => ({
  useTagResolution: () => resolution.value,
}))

const SETUP: ImportSetup = {
  sourceId: 'pi-1',
  featureTags: [],
  targetTag: 'LAB_X',
  start: '',
  end: '',
}

function imp(setup: Partial<ImportSetup> = {}): UseModelImportResult {
  return {
    path: 'upload',
    setup: { ...SETUP, ...setup },
    file: null,
    problem: null,
    busy: null,
    error: null,
    datasetReady: false,
    choosePath: vi.fn(),
    updateSetup: vi.fn(),
    uploadFile: vi.fn(),
    prepareDataset: vi.fn(),
  }
}

function renderSection(
  i: UseModelImportResult,
  knowledge: InputKnowledge,
  over: { inspecting?: boolean; inspectionError?: string | null } = {},
) {
  return render(
    <ImportInputsSection
      imp={i}
      knowledge={knowledge}
      inspecting={over.inspecting ?? false}
      inspectionError={over.inspectionError ?? null}
    />,
  )
}

const NAMES: InputKnowledge = {
  kind: 'names',
  names: ['FLOW_1', 'temp_2', 'PRES_3'],
}

beforeEach(() => {
  resolution.value = {
    resolved: new Map([
      ['FLOW_1', { actualName: 'FLOW_1' }],
      ['temp_2', { actualName: 'TEMP_2' }],
    ]),
    notFound: ['PRES_3'],
    loading: false,
    error: null,
    refetch: () => {},
  }
})

describe('ImportInputsSection — the model recorded its input names', () => {
  it('lists them, and says which the source has under the exact same name', () => {
    renderSection(imp(), NAMES)

    const list = within(screen.getByRole('list', { name: 'Model inputs' }))
    expect(list.getByText('FLOW_1').closest('li')).toHaveTextContent(
      'Found, not picked',
    )
    expect(list.getByText('temp_2').closest('li')).toHaveTextContent(
      'Source spells it TEMP_2',
    )
    expect(list.getByText('PRES_3').closest('li')).toHaveTextContent(
      'Not in this source',
    )
  })

  it('picks the exact matches for the user when nothing is picked yet', () => {
    const i = imp()
    renderSection(i, NAMES)

    // Only FLOW_1: a case-only match would be refused in Step 3.
    expect(i.updateSetup).toHaveBeenCalledWith({ featureTags: ['FLOW_1'] })
  })

  it('never overwrites inputs the user already picked, but offers to', async () => {
    const i = imp({ featureTags: ['OTHER'] })
    renderSection(i, NAMES)

    expect(i.updateSetup).not.toHaveBeenCalled()
    await userEvent.click(
      screen.getByRole('button', { name: "Use the model's inputs" }),
    )
    expect(i.updateSetup).toHaveBeenCalledWith({ featureTags: ['FLOW_1'] })
  })

  it('offers no reorder: the platform uses the model order', () => {
    renderSection(imp({ featureTags: ['FLOW_1'] }), NAMES)

    expect(screen.queryByRole('button', { name: /Move/ })).toBeNull()
    expect(screen.queryByRole('button', { name: /Paste a list/ })).toBeNull()
    expect(
      screen.getByText(/You do not need to order anything/),
    ).toBeInTheDocument()
  })

  it('waits for the source check before picking anything', () => {
    resolution.value = { ...resolution.value, loading: true }
    const i = imp()
    renderSection(i, NAMES)

    expect(i.updateSetup).not.toHaveBeenCalled()
    expect(screen.getAllByText('Checking…')).toHaveLength(3)
  })

  it('does not pick from a check that failed, and says the check failed', () => {
    resolution.value = {
      ...resolution.value,
      resolved: new Map(),
      error: 'Could not verify tags against 1 of 1 source(s).',
    }
    const i = imp()
    renderSection(i, NAMES)

    expect(i.updateSetup).not.toHaveBeenCalled()
    expect(
      screen.getByText(/Could not verify tags against 1 of 1 source/),
    ).toBeInTheDocument()
  })
})

describe('ImportInputsSection — only a count, or nothing known', () => {
  it('lets the user move an input up or down', async () => {
    const i = imp({ featureTags: ['A', 'B', 'C'] })
    renderSection(i, { kind: 'count', count: 3 })

    await userEvent.click(screen.getByRole('button', { name: 'Move B up' }))
    expect(i.updateSetup).toHaveBeenCalledWith({
      featureTags: ['B', 'A', 'C'],
    })

    await userEvent.click(screen.getByRole('button', { name: 'Move B down' }))
    expect(i.updateSetup).toHaveBeenCalledWith({
      featureTags: ['A', 'C', 'B'],
    })

    expect(screen.getByRole('button', { name: 'Move A up' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Move C down' })).toBeDisabled()
  })

  it('takes a pasted list in the order given, without the lab tag', async () => {
    const i = imp({ featureTags: ['OLD'] })
    renderSection(i, { kind: 'unknown' })

    await userEvent.click(screen.getByRole('button', { name: /Paste a list/ }))
    await userEvent.type(
      screen.getByLabelText(/Tag names, one per line/),
      'TAG_C{enter}LAB_X{enter}TAG_A',
    )
    await userEvent.click(screen.getByRole('button', { name: /Use these/ }))

    expect(i.updateSetup).toHaveBeenCalledWith({
      featureTags: ['TAG_C', 'TAG_A'],
    })
  })

  it('flags a count that does not match what the model expects', () => {
    renderSection(imp({ featureTags: ['A', 'B'] }), {
      kind: 'count',
      count: 3,
    })

    expect(screen.getByText('Inputs (2 of 3)')).toBeInTheDocument()
    expect(
      screen.getByText('The model expects 3 inputs; 2 picked.'),
    ).toBeInTheDocument()
  })

  it('warns, once the count matches, that the order cannot be checked', () => {
    renderSection(imp({ featureTags: ['A', 'B', 'C'] }), {
      kind: 'count',
      count: 3,
    })

    expect(screen.getByText(/the platform cannot check it/)).toBeInTheDocument()
  })

  it('says the order only matters for a model with no names, when nothing is known', () => {
    renderSection(imp({ featureTags: ['A'] }), { kind: 'unknown' })

    expect(
      screen.getByText(/only matters for a model trained on a plain array/),
    ).toBeInTheDocument()
  })
})

describe('ImportInputsSection — inspection progress', () => {
  it('shows that the file is being read', () => {
    renderSection(imp(), { kind: 'unknown' }, { inspecting: true })

    expect(screen.getByRole('status')).toHaveTextContent(
      'Reading which inputs the model expects',
    )
  })

  it('shows why the file could not be read, and falls back to picking by hand', () => {
    renderSection(
      imp(),
      { kind: 'unknown' },
      { inspectionError: 'No module named xgboost.' },
    )

    expect(screen.getByText(/No module named xgboost/)).toHaveTextContent(
      /Pick the inputs by hand/,
    )
    expect(
      screen.getByRole('button', { name: /Paste a list/ }),
    ).toBeInTheDocument()
  })
})
