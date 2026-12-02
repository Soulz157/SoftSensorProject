import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createStore, Provider } from 'jotai'
import {
  mpServerDraftIdAtom,
  mpTrainingResultAtom,
} from '@/store/model-pipeline'
import {
  mpImportFileAtom,
  mpPathAtom,
  mpTargetModelAtom,
} from '@/store/model-import'
import { Phase6Deploy } from '../phase-6-deploy'
import { brandModelVersionNumber } from '@/lib/model-version-number'
import { modelVersionService } from '@/services/model-version'
import { inferenceWindowService } from '@/services/inference-window'
import { modelImportService } from '@/services/model-import'
import type { ModelImportInfo } from '@/services/model-import'
import type { UsePipelineNavResult } from '@/hooks/model/use-model-pipeline-nav'

/**
 * MODEL-IMPORT-005. Saving an uploaded model is allowed once it is scored, but
 * going live waits for an administrator's approval of the file: the platform
 * refuses to serve an unapproved upload, so offering a deploy would only fail
 * after a promote had already happened.
 */

vi.mock('@/hooks/model/use-draft-run-evaluation', async importOriginal => {
  const actual =
    await importOriginal<
      typeof import('@/hooks/model/use-draft-run-evaluation')
    >()
  return {
    ...actual,
    useDraftRunEvaluation: () => ({
      run: null,
      fit: null,
      manifest: null,
      loading: false,
      error: null,
      triggerScoring: async () => {},
    }),
  }
})
const commit = vi.fn(async () => ({
  modelId: 'model-1',
  version: brandModelVersionNumber(1),
}))
vi.mock('@/hooks/model/use-model-commit', () => ({
  useModelCommit: () => commit,
}))
vi.mock('@/hooks/use-all-models', () => ({ useRefreshModels: () => () => {} }))
vi.mock('@/services/model', () => ({ updateModel: vi.fn() }))
vi.mock('@/services/model-version', () => ({
  modelVersionService: {
    promote: vi.fn().mockResolvedValue({}),
    // MODEL-IMPORT-009. A new version is compared with the current one.
    list: vi.fn().mockResolvedValue([]),
  },
}))
vi.mock('@/services/inference-window', () => ({
  inferenceWindowService: { putSchedule: vi.fn().mockResolvedValue({}) },
}))
vi.mock('@/services/model-import', async importOriginal => {
  const actual =
    await importOriginal<typeof import('@/services/model-import')>()
  return { ...actual, modelImportService: { get: vi.fn() } }
})
const nav = vi.hoisted(() => ({ push: vi.fn() }))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: nav.push }),
}))
vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() },
}))

const NAV = {
  goTo: vi.fn(),
  selectedDataset: { id: 'ds-1', name: 'Import dataset' },
  targetVariables: ['LAB_X'],
  algorithms: ['ols'],
  trainTestSplit: 80,
  findBestParams: false,
  autoRetrain: false,
  setAutoRetrain: vi.fn(),
  warnSd: 1.5,
  setWarnSd: vi.fn(),
  criticalSd: 3,
  setCriticalSd: vi.fn(),
  driftMonitor: false,
  setDriftMonitor: vi.fn(),
  modelLimitNote: null,
} as unknown as UsePipelineNavResult

const FILE: ModelImportInfo = {
  id: 'imp-1',
  fileName: 'boiler.joblib',
  sizeBytes: 2048,
  checksum: 'a'.repeat(64),
  status: 'VALID',
  validation: null,
  approvedAt: null,
  createdAt: '2026-11-24T08:00:00.000Z',
}

const getImport = vi.mocked(modelImportService.get)

function renderPhase6(
  file: ModelImportInfo | null,
  path = 'upload',
  target: { id: string; name: string } | null = null,
) {
  const store = createStore()
  store.set(mpTargetModelAtom, target)
  store.set(mpServerDraftIdAtom, 'draft-1')
  store.set(mpPathAtom, path as 'upload' | 'train')
  store.set(mpImportFileAtom, file)
  store.set(mpTrainingResultAtom, {
    runId: 'run-1',
    algorithm: 'imported' as never,
    metrics: null,
    trainedAt: '2026-11-24T08:05:00.000Z',
    cvFoldsKey: null,
  })
  return render(
    <Provider store={store}>
      <Phase6Deploy nav={NAV} />
    </Provider>,
  )
}

beforeEach(() => {
  vi.clearAllMocks()
  // By default the server agrees with what Step 1 stored.
  getImport.mockResolvedValue({ data: FILE } as never)
})

describe('Phase6Deploy — an uploaded model', () => {
  it('lets the model be saved but not deployed while the file is unapproved', async () => {
    renderPhase6(FILE)

    expect(screen.getByRole('button', { name: 'Save Model' })).toBeEnabled()
    expect(screen.getByRole('button', { name: /Save & Deploy/ })).toBeDisabled()
    expect(
      screen.getByText(/administrator has to approve/i),
    ).toBeInTheDocument()
    expect(screen.getByText('Waiting for approval')).toBeInTheDocument()
    await waitFor(() => expect(getImport).toHaveBeenCalledWith('draft-1'))
  })

  it('offers the deploy once the file is approved', async () => {
    const approved = { ...FILE, approvedAt: '2026-11-24T09:00:00.000Z' }
    getImport.mockResolvedValue({ data: approved } as never)
    renderPhase6(approved)

    expect(screen.getByRole('button', { name: /Save & Deploy/ })).toBeEnabled()
    expect(screen.getByText('Approved')).toBeInTheDocument()
    expect(
      screen.queryByText(/administrator has to approve/i),
    ).not.toBeInTheDocument()
  })

  it('re-reads the approval on arrival, so an approval given meanwhile unlocks the deploy', async () => {
    getImport.mockResolvedValue({
      data: { ...FILE, approvedAt: '2026-11-24T09:00:00.000Z' },
    } as never)
    renderPhase6(FILE) // Step 1 stored it before the approval

    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: /Save & Deploy/ }),
      ).toBeEnabled(),
    )
  })

  it('"Check again" picks up an approval without leaving the step', async () => {
    renderPhase6(FILE)
    await waitFor(() => expect(getImport).toHaveBeenCalledTimes(1))
    getImport.mockResolvedValue({
      data: { ...FILE, approvedAt: '2026-11-24T09:00:00.000Z' },
    } as never)

    await userEvent.click(screen.getByRole('button', { name: 'Check again' }))

    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: /Save & Deploy/ }),
      ).toBeEnabled(),
    )
  })

  it('saving without deploying never promotes or schedules', async () => {
    renderPhase6(FILE)

    await userEvent.click(screen.getByRole('button', { name: 'Save Model' }))

    await waitFor(() => expect(commit).toHaveBeenCalledTimes(1))
    expect(modelVersionService.promote).not.toHaveBeenCalled()
    expect(inferenceWindowService.putSchedule).not.toHaveBeenCalled()
  })

  it('describes the upload instead of an algorithm, split or tuning it never had', () => {
    renderPhase6(FILE)

    expect(screen.getByText(/Uploaded: boiler\.joblib/)).toBeInTheDocument()
    expect(screen.queryByText('Algorithms')).not.toBeInTheDocument()
    expect(screen.queryByText('Train / Test split')).not.toBeInTheDocument()
    expect(screen.queryByText('Automated tuning')).not.toBeInTheDocument()
  })

  it('offers no auto-retrain: an uploaded model cannot be retrained', () => {
    renderPhase6(FILE)

    expect(screen.queryByLabelText('Auto-retrain')).not.toBeInTheDocument()
  })

  it('leaves a trained model exactly as it was: deploy open, no approval notes', () => {
    renderPhase6(null, 'train')

    expect(screen.getByRole('button', { name: /Save & Deploy/ })).toBeEnabled()
    expect(screen.getByLabelText('Auto-retrain')).toBeInTheDocument()
    expect(screen.getByText('Algorithms')).toBeInTheDocument()
    expect(screen.queryByText('Approval')).not.toBeInTheDocument()
    expect(getImport).not.toHaveBeenCalled()
  })
})

describe('Phase6Deploy — a new version of an uploaded model (MODEL-IMPORT-006-T04)', () => {
  const TARGET = { id: 'model-9', name: 'Uploaded pH' }

  it('says it saves a new version of that model, and offers no deploy', () => {
    renderPhase6(FILE, 'upload', TARGET)

    expect(
      screen.getByText('Save as a new version of Uploaded pH'),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: 'Save as new version' }),
    ).toBeEnabled()
    expect(screen.queryByRole('button', { name: /Save & Deploy/ })).toBeNull()
  })

  it("leaves the model's own monitoring settings alone", () => {
    renderPhase6(FILE, 'upload', TARGET)

    expect(screen.queryByLabelText('Drift monitor')).toBeNull()
    expect(screen.queryByText(/Monitoring & retrain/)).toBeNull()
  })

  it("saves, then lands on the model's Versions tab to promote it", async () => {
    renderPhase6(FILE, 'upload', TARGET)

    await userEvent.click(
      screen.getByRole('button', { name: 'Save as new version' }),
    )

    await waitFor(() => expect(commit).toHaveBeenCalledTimes(1))
    expect(nav.push).toHaveBeenCalledWith('/models/model-1?tab=versions')
    expect(modelVersionService.promote).not.toHaveBeenCalled()
  })
})
