import { describe, it, expect, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import { NewVersionComparison } from '../new-version-comparison'
import { mpTargetModelAtom } from '@/store/model-import'
import { mpTrainingResultAtom } from '@/store/model-pipeline'

const same = vi.hoisted(() => ({
  value: { comparison: null as unknown, loading: false, error: null },
}))
vi.mock('@/hooks/model/use-live-version-comparison', () => ({
  useLiveVersionComparison: () => same.value,
}))

vi.mock('@/hooks/model/use-model-versions', () => ({
  useModelVersions: () => ({
    versions: [
      {
        id: 'v3',
        version: 3,
        name: null,
        stage: 'PRODUCTION',
        algorithm: 'xgboost',
        retrainStrategy: null,
        createdAt: '2026-11-01T00:00:00Z',
        archivedAt: null,
        metrics: { r2: 0.8, rmse: 1.0, mae: 0.9 },
      },
    ],
    loading: false,
    error: null,
    refetch: vi.fn(),
  }),
}))

function renderCard(withTarget: boolean) {
  const store = createStore()
  if (withTarget) store.set(mpTargetModelAtom, { id: 'm-1', name: 'Boiler pH' })
  store.set(mpTrainingResultAtom, {
    runId: 'run-1',
    algorithm: 'imported' as never,
    metrics: { r2: 0.9, rmse: 0.8, mae: 0.7 },
    trainedAt: '2026-11-26T00:00:00Z',
    cvFoldsKey: null,
  } as never)
  return render(
    <Provider store={store}>
      <NewVersionComparison />
    </Provider>,
  )
}

describe('NewVersionComparison', () => {
  it('compares on the same reference rows when the live version can be scored on them', () => {
    same.value = {
      comparison: {
        comparable: true,
        version: 3,
        rows: 120,
        skippedRows: 4,
        current: { r2: 0.7, rmse: 1.2, mae: 1.0 },
        upload: { r2: 0.9, rmse: 0.8, mae: 0.7 },
      },
      loading: false,
      error: null,
    }
    renderCard(true)
    const card = screen.getByRole('region', {
      name: 'Compared with Boiler pH v3 (live) on the same 120 reference rows',
    })
    expect(within(card).getAllByRole('row')[1]).toHaveTextContent(
      'R²0.70000.9000+0.2000 (better)',
    )
    expect(card).toHaveTextContent('identical rows and lab values')
    expect(card).toHaveTextContent('4 row(s) were left out')
  })

  it('falls back to each version’s own figures, saying why', () => {
    same.value = {
      comparison: {
        comparable: false,
        reason:
          'The reference rows do not carry what the current version reads: B.',
      },
      loading: false,
      error: null,
    }
    renderCard(true)
    const card = screen.getByRole('region', {
      name: 'Compared with Boiler pH v3 (live)',
    })
    expect(card).toHaveTextContent(
      'Not compared on the same rows: The reference rows do not carry',
    )
    expect(card).toHaveTextContent('treat this as a guide')
  })

  it('compares the upload with the live version of the same model', () => {
    same.value = { comparison: null, loading: false, error: null }
    renderCard(true)
    const card = screen.getByRole('region', {
      name: 'Compared with Boiler pH v3 (live)',
    })
    const rows = within(card).getAllByRole('row').slice(1)
    expect(rows.map(r => r.textContent)).toEqual([
      'R²0.80000.9000+0.1000 (better)',
      'RMSE1.0000.8000-0.2000 (better)',
      'MAE0.90000.7000-0.2000 (better)',
    ])
    expect(card).toHaveTextContent('This upload is better on 3 of 3 metrics.')
    expect(card).toHaveTextContent('stays live until you promote it')
  })

  it('shows nothing when this is not a new version', () => {
    const { container } = renderCard(false)
    expect(container).toBeEmptyDOMElement()
  })
})
