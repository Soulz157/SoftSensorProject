import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import type { ReactNode } from 'react'
import {
  INSPECTION_TIMEOUT_MS,
  useImportInspection,
} from '../use-import-inspection'
import { modelImportService } from '@/services/model-import'
import type { ModelImportInfo } from '@/services/model-import'
import { mpImportFileAtom } from '@/store/model-import'
import { mpServerDraftIdAtom } from '@/store/model-pipeline'

/**
 * MODEL-IMPORT-005. After an upload Step 1 waits for the sandbox to read which
 * inputs the model expects — but never forever, and never letting a stale reply
 * overwrite a newer upload.
 */

vi.mock('@/services/model-import', async importOriginal => {
  const actual =
    await importOriginal<typeof import('@/services/model-import')>()
  return { ...actual, modelImportService: { get: vi.fn() } }
})
const get = vi.mocked(modelImportService.get)

function file(over: Partial<ModelImportInfo> = {}): ModelImportInfo {
  return {
    id: 'imp-1',
    fileName: 'boiler.joblib',
    sizeBytes: 2048,
    checksum: 'a'.repeat(64),
    status: 'UPLOADED',
    validation: null,
    approvedAt: null,
    inspection: {
      status: 'RUNNING',
      inputNames: null,
      inputCount: null,
      error: null,
    },
    createdAt: '2026-11-24T08:00:00.000Z',
    ...over,
  }
}

function setup(initial: ModelImportInfo | null) {
  const store = createStore()
  store.set(mpServerDraftIdAtom, 'draft-1')
  store.set(mpImportFileAtom, initial)
  const wrapper = ({ children }: { children: ReactNode }) => (
    <Provider store={store}>{children}</Provider>
  )
  return { store, ...renderHook(() => useImportInspection(), { wrapper }) }
}

beforeEach(() => vi.useFakeTimers())
afterEach(() => {
  vi.useRealTimers()
  vi.clearAllMocks()
})

describe('useImportInspection', () => {
  it('polls while the file is being read and stores the answer', async () => {
    const done = file({
      inspection: {
        status: 'DONE',
        inputNames: ['FLOW_1'],
        inputCount: 1,
        error: null,
      },
    })
    get.mockResolvedValue({ data: done } as never)
    const { store, result } = setup(file())

    expect(result.current.inspecting).toBe(true)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000)
    })

    expect(get).toHaveBeenCalledWith('draft-1')
    expect(store.get(mpImportFileAtom)?.inspection?.inputNames).toEqual([
      'FLOW_1',
    ])
    expect(result.current.inspecting).toBe(false)
  })

  it('does nothing once the read has finished, or without an upload', () => {
    setup(
      file({
        inspection: {
          status: 'DONE',
          inputNames: null,
          inputCount: 2,
          error: null,
        },
      }),
    )
    setup(null)

    vi.advanceTimersByTime(10_000)
    expect(get).not.toHaveBeenCalled()
  })

  it('ignores a reply about a different upload', async () => {
    get.mockResolvedValue({
      data: file({ id: 'imp-OLD', fileName: 'old.pkl' }),
    } as never)
    const { store } = setup(file())

    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000)
    })

    expect(store.get(mpImportFileAtom)?.id).toBe('imp-1')
  })

  it('gives up after the timeout so the user picks the inputs by hand', async () => {
    get.mockResolvedValue({ data: file() } as never)
    const { result } = setup(file())

    await act(async () => {
      await vi.advanceTimersByTimeAsync(INSPECTION_TIMEOUT_MS + 4000)
    })

    expect(result.current.timedOut).toBe(true)
    expect(result.current.inspecting).toBe(false)
  })

  it('keeps polling through a dropped request', async () => {
    get
      .mockRejectedValueOnce(new Error('network'))
      .mockResolvedValue({ data: file() } as never)
    const { result } = setup(file())

    await act(async () => {
      await vi.advanceTimersByTimeAsync(4000)
    })

    expect(get).toHaveBeenCalledTimes(2)
    expect(result.current.inspecting).toBe(true)
  })
})
