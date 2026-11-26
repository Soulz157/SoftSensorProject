import { describe, it, expect, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import { Phase3ImportCheck } from '../phase-3-import-check'
import { mpImportReferenceAtom } from '@/store/model-import'

/**
 * MODEL-IMPORT-007. Step 3 of the upload path scores every reference row, so
 * it offers no range to skip, and shows the metrics the reference file
 * reported beside the ones the check measures.
 */

const check = vi.hoisted(() => ({
  value: {
    status: 'idle' as 'idle' | 'training' | 'done' | 'error',
    progress: 0,
    start: vi.fn(),
    reset: vi.fn(),
  },
}))
vi.mock('@/hooks/model/use-import-check', () => ({
  useImportCheck: () => check.value,
}))

function renderStep() {
  const store = createStore()
  store.set(mpImportReferenceAtom, {
    reference: {
      schemaVersion: 1,
      target: 'LAB_X',
      inputs: ['TAG_A'],
      metrics: { r2: 0.91, rmse: 0.42, mae: 0.31, mape: 3.2 },
      rows: [],
    },
    summary: {
      fileName: 'r.json',
      inputs: ['TAG_A'],
      target: 'LAB_X',
      rowCount: 10,
      labelledCount: 5,
      period: null,
      interval: null,
      featureCount: 0,
      rawTags: ['TAG_A'],
      rangeCount: 0,
      metrics: { r2: 0.91, rmse: 0.42, mae: 0.31, mape: 3.2 },
    },
  })
  return render(
    <Provider store={store}>
      <Phase3ImportCheck />
    </Provider>,
  )
}

describe('Phase3ImportCheck', () => {
  it('offers no range to skip: every reference row is scored', () => {
    renderStep()
    expect(screen.queryByRole('slider')).toBeNull()
  })

  it('lists the reported metrics, required ones first, before the check runs', () => {
    renderStep()
    const rows = within(screen.getByRole('table')).getAllByRole('row')
    expect(rows.slice(1).map(r => r.textContent)).toEqual([
      'R20.9100—',
      'RMSE0.4200—',
      'MAE0.3100—',
      'MAPE3.200—',
    ])
  })
})
