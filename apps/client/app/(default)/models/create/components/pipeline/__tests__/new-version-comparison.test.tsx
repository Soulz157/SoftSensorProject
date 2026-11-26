import { describe, it, expect, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import { NewVersionComparison } from '../new-version-comparison'
import { mpTargetModelAtom } from '@/store/model-import'
import { mpTrainingResultAtom } from '@/store/model-pipeline'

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
  it('compares the upload with the live version of the same model', () => {
    renderCard(true)
    const card = screen.getByRole('region', {
      name: 'Compared with v3 (live)',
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
