import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import { mpImportSetupAtom } from '@/store/model-import'
import { Phase2ImportReview } from '../phase-2-import-review'
import type { UsePipelineNavResult } from '@/hooks/model/use-model-pipeline-nav'
import type { SavedDataset } from '@/store/datasets'

/**
 * MODEL-IMPORT-005. Step 2 of the upload path shows what was fetched and the
 * role of each tag. It must not offer what the usual review does and an import
 * cannot honour: editing the dataset in Data Studio (it is hidden there and
 * belongs to this draft) or a training/validation split (nothing is trained).
 */

const DATASET = {
  id: 'ds-1',
  name: 'Import dataset',
  rowCount: 1200,
  missingPct: 2.54,
  tags: ['TAG_A', 'TAG_B', 'LAB_X'],
} as SavedDataset

function renderReview(dataset: SavedDataset | null) {
  const store = createStore()
  store.set(mpImportSetupAtom, {
    sourceId: 'src-1',
    featureTags: ['TAG_A', 'TAG_B'],
    targetTag: 'LAB_X',
    start: '2026-11-01T08:00',
    end: '2026-11-02T08:00',
  })
  const nav = { selectedDataset: dataset } as UsePipelineNavResult
  return render(
    <Provider store={store}>
      <Phase2ImportReview nav={nav} />
    </Provider>,
  )
}

describe('Phase2ImportReview', () => {
  it('shows the size of what was fetched', () => {
    renderReview(DATASET)

    expect(screen.getByText('1,200')).toBeInTheDocument()
    expect(screen.getByText('2.5%')).toBeInTheDocument()
    expect(screen.getByText('3')).toBeInTheDocument()
  })

  it('gives each tag its role: inputs in order, then the lab tag', () => {
    renderReview(DATASET)

    const items = screen.getAllByRole('listitem').map(li => li.textContent)
    expect(items).toEqual(['TAG_AInput', 'TAG_BInput', 'LAB_XLab (target)'])
  })

  it('says the data is raw, so nobody expects it cleaned', () => {
    renderReview(DATASET)

    expect(
      screen.getByText(/Nothing has been cleaned or scaled/),
    ).toBeInTheDocument()
  })

  it('offers no Data Studio edit and no train/validation split', () => {
    renderReview(DATASET)

    expect(screen.queryByRole('button')).not.toBeInTheDocument()
    expect(screen.queryByText(/validation/i)).not.toBeInTheDocument()
    expect(screen.queryByText(/training/i)).not.toBeInTheDocument()
  })

  it('points back to Step 1 when no data has been fetched yet', () => {
    renderReview(null)

    expect(
      screen.getByText(/Fetch the data in Step 1 first/),
    ).toBeInTheDocument()
  })
})
