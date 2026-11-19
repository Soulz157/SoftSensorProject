import { describe, it, expect, vi, beforeEach } from 'vitest'
import { ensureDraftId, ensureBronzeArtifactId } from '../dataset-draft-bronze'
import { datasetDraftService } from '@/services/dataset-draft'
import type { SavedDataSource } from '@/lib/mock-data-sources'

vi.mock('@/services/dataset-draft', () => ({
  datasetDraftService: {
    create: vi.fn(),
    materialize: vi.fn(),
  },
}))

const SOURCE: SavedDataSource = {
  id: 'src-1',
  name: 'PI Prod',
  type: 'aveva',
  host: 'pi.example.com',
  username: 'svc',
  dbName: 'PIServer',
  status: 'connected',
} as SavedDataSource

function deferred<T>() {
  let resolve!: (v: T) => void
  let reject!: (e: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

describe('dataset-draft-bronze in-flight dedup', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('ensureBronzeArtifactId: two concurrent callers for the same draft+tags share one materialize call', async () => {
    const gate = deferred<{ data: { id: string } }>()
    vi.mocked(datasetDraftService.materialize).mockReturnValue(
      gate.promise as never,
    )

    const ctx = {
      workspaceId: 'ws-1',
      selectedSources: [SOURCE],
      customDateRange: { from: '2026-01-01T00:00', to: '2026-01-02T00:00' },
      holdoutRange: null,
      customInterval: null,
      fetchConfig: {
        summaryDuration: '',
        calBasis: 'time',
        summaryType: 'average',
        batchSize: 50,
      } as never,
      period: '1min' as never,
    }

    // Background warm and Step 3.2's lazy ensureBronze both call this for the
    // SAME draft + same tags before either resolves — the exact race that
    // motivated the dedup.
    const call1 = ensureBronzeArtifactId(ctx, 'draft-1', null, ['TI-101'])
    const call2 = ensureBronzeArtifactId(ctx, 'draft-1', null, ['TI-101'])

    gate.resolve({ data: { id: 'artifact-1' } })

    const [id1, id2] = await Promise.all([call1, call2])
    expect(id1).toBe('artifact-1')
    expect(id2).toBe('artifact-1')
    expect(datasetDraftService.materialize).toHaveBeenCalledTimes(1)
  })

  it('a failed in-flight call propagates to every awaiting caller, then frees the key for a fresh attempt', async () => {
    vi.mocked(datasetDraftService.materialize).mockRejectedValueOnce(
      new Error('source unreachable'),
    )

    const ctx = {
      workspaceId: 'ws-1',
      selectedSources: [SOURCE],
      customDateRange: { from: '2026-01-01T00:00', to: '2026-01-02T00:00' },
      holdoutRange: null,
      customInterval: null,
      fetchConfig: {
        summaryDuration: '',
        calBasis: 'time',
        summaryType: 'average',
        batchSize: 50,
      } as never,
      period: '1min' as never,
    }

    const call1 = ensureBronzeArtifactId(ctx, 'draft-1', null, ['TI-101'])
    const call2 = ensureBronzeArtifactId(ctx, 'draft-1', null, ['TI-101'])

    await expect(call1).rejects.toThrow('source unreachable')
    await expect(call2).rejects.toThrow('source unreachable')
    expect(datasetDraftService.materialize).toHaveBeenCalledTimes(1)

    // Key is freed after settling — a later, separate attempt tries again
    // fresh rather than being stuck on the failed promise forever.
    vi.mocked(datasetDraftService.materialize).mockResolvedValueOnce({
      data: { id: 'artifact-2' },
    } as never)
    const id = await ensureBronzeArtifactId(ctx, 'draft-1', null, ['TI-101'])
    expect(id).toBe('artifact-2')
    expect(datasetDraftService.materialize).toHaveBeenCalledTimes(2)
  })

  it('ensureDraftId: two concurrent callers for the same workspace share one create call', async () => {
    const gate = deferred<{ data: { id: string } }>()
    vi.mocked(datasetDraftService.create).mockReturnValue(gate.promise as never)

    const call1 = ensureDraftId(
      { workspaceId: 'ws-1', selectedSources: [SOURCE] },
      null,
    )
    const call2 = ensureDraftId(
      { workspaceId: 'ws-1', selectedSources: [SOURCE] },
      null,
    )

    gate.resolve({ data: { id: 'draft-1' } })

    const [id1, id2] = await Promise.all([call1, call2])
    expect(id1).toBe('draft-1')
    expect(id2).toBe('draft-1')
    expect(datasetDraftService.create).toHaveBeenCalledTimes(1)
  })

  it('different tag sets for the same draft do NOT share a key — each materializes independently', async () => {
    vi.mocked(datasetDraftService.materialize)
      .mockResolvedValueOnce({ data: { id: 'artifact-a' } } as never)
      .mockResolvedValueOnce({ data: { id: 'artifact-b' } } as never)

    const ctx = {
      workspaceId: 'ws-1',
      selectedSources: [SOURCE],
      customDateRange: { from: '2026-01-01T00:00', to: '2026-01-02T00:00' },
      holdoutRange: null,
      customInterval: null,
      fetchConfig: {
        summaryDuration: '',
        calBasis: 'time',
        summaryType: 'average',
        batchSize: 50,
      } as never,
      period: '1min' as never,
    }

    const [idA, idB] = await Promise.all([
      ensureBronzeArtifactId(ctx, 'draft-1', null, ['TI-101']),
      ensureBronzeArtifactId(ctx, 'draft-1', null, ['TI-102']),
    ])

    expect(idA).toBe('artifact-a')
    expect(idB).toBe('artifact-b')
    expect(datasetDraftService.materialize).toHaveBeenCalledTimes(2)
  })
})

describe('dataset-draft-bronze holdout wiring (DS-LAKE-018-T03)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  const baseCtx = {
    workspaceId: 'ws-1',
    selectedSources: [SOURCE],
    customDateRange: { from: '2026-01-01T00:00', to: '2026-01-02T00:00' },
    customInterval: null,
    fetchConfig: {
      summaryDuration: '',
      calBasis: 'time',
      summaryType: 'average',
      batchSize: 50,
    } as never,
    period: '1min' as never,
  }

  it('sends holdout, toPiTime-formatted, when one is selected', async () => {
    vi.mocked(datasetDraftService.materialize).mockResolvedValue({
      data: { id: 'artifact-1' },
    } as never)

    await ensureBronzeArtifactId(
      {
        ...baseCtx,
        holdoutRange: { from: '2026-01-01T12:00', to: '2026-01-01T18:00' },
      },
      'draft-1',
      null,
      ['TI-101'],
    )

    const call = vi.mocked(datasetDraftService.materialize).mock.calls[0]!
    expect(call[1].holdout).toEqual({
      from: '2026-01-01 12:00:00',
      to: '2026-01-01 18:00:00',
    })
  })

  it('omits holdout entirely when none is selected — behaves exactly as today', async () => {
    vi.mocked(datasetDraftService.materialize).mockResolvedValue({
      data: { id: 'artifact-2' },
    } as never)

    await ensureBronzeArtifactId(
      { ...baseCtx, holdoutRange: null },
      'draft-1',
      null,
      ['TI-102'],
    )

    const call = vi.mocked(datasetDraftService.materialize).mock.calls[0]!
    expect(call[1]).not.toHaveProperty('holdout')
  })
})

describe('dataset-draft-bronze PI summary settings (2026-10-19)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('sends the bucket AND the Historical Fetch Settings - the BRONZE is what trains', async () => {
    vi.mocked(datasetDraftService.materialize).mockResolvedValue({
      data: { id: 'artifact-3' },
    } as never)

    await ensureBronzeArtifactId(
      {
        workspaceId: 'ws-1',
        selectedSources: [SOURCE],
        customDateRange: { from: '2026-01-01T00:00', to: '2026-01-02T00:00' },
        customInterval: null,
        fetchConfig: {
          summaryDuration: '',
          calBasis: 'EventWeighted',
          summaryType: ['Maximum'],
          batchSize: 50,
        },
        period: '1h',
        holdoutRange: null,
      },
      'draft-2',
      null,
      ['TI-103'],
    )

    const body = vi.mocked(datasetDraftService.materialize).mock.calls[0]![1]
    expect(body).toMatchObject({
      summaryDuration: '1h',
      calBasis: 'EventWeighted',
      summaryType: ['Maximum'],
      batchSize: 50,
    })
  })
})

describe('dataset-draft-bronze CSV source (CSV-B3)', () => {
  const CSV: SavedDataSource = {
    id: 'csv-1',
    name: 'Plant export',
    type: 'csv',
    host: '',
    username: '',
    dbName: '',
    status: 'connected',
    config: {
      fileName: 'plant.csv',
      columns: ['TI-101', 'FI-102'],
      timestampColumn: 'timestamp',
      rowCount: 721,
      from: '2026-01-01T00:00:00',
      to: '2026-01-31T00:00:00',
    },
  } as SavedDataSource

  const NO_FILE: SavedDataSource = {
    ...CSV,
    id: 'csv-2',
    config: {},
  } as SavedDataSource

  // The wizard's PI controls (date range, Historical Fetch Settings) do not
  // apply to a file: the span and the bucket come from the file itself.
  const ctx = (sources: SavedDataSource[]) => ({
    workspaceId: 'ws-1',
    selectedSources: sources,
    customDateRange: null,
    holdoutRange: null,
    customInterval: null,
    fetchConfig: {
      summaryDuration: '',
      calBasis: 'TimeWeighted',
      summaryType: ['Average'],
      batchSize: 300,
    } as never,
    period: '1min' as never,
  })

  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('ensureDraftId creates a draft for a CSV source that has a file', async () => {
    vi.mocked(datasetDraftService.create).mockResolvedValue({
      data: { id: 'draft-1' },
    } as never)
    const id = await ensureDraftId(
      { workspaceId: 'ws-1', selectedSources: [CSV] },
      null,
    )
    expect(id).toBe('draft-1')
    expect(datasetDraftService.create).toHaveBeenCalledWith({
      workspaceId: 'ws-1',
      sourceIds: ['csv-1'],
    })
  })

  it('ensureDraftId still refuses a CSV connection with no file', async () => {
    await expect(
      ensureDraftId({ workspaceId: 'ws-9', selectedSources: [NO_FILE] }, null),
    ).rejects.toThrow(/PI \/ AVEVA|file/)
    expect(datasetDraftService.create).not.toHaveBeenCalled()
  })

  it("materializes the file's whole span, averaged into the interval the browser also uses", async () => {
    vi.mocked(datasetDraftService.materialize).mockResolvedValue({
      data: { id: 'art-1' },
    } as never)
    await ensureBronzeArtifactId(ctx([CSV]), 'draft-1', null, [
      'TI-101',
      'FI-102',
    ])
    expect(datasetDraftService.materialize).toHaveBeenCalledWith('draft-1', {
      sourceId: 'csv-1',
      tags: ['TI-101', 'FI-102'],
      startTime: '2026-01-01 00:00:00',
      endTime: '2026-01-31 00:00:00',
      summaryDuration: '1h',
    })
  })

  it('does not need a date range from the wizard', async () => {
    vi.mocked(datasetDraftService.materialize).mockResolvedValue({
      data: { id: 'art-2' },
    } as never)
    await expect(
      ensureBronzeArtifactId(ctx([CSV]), 'draft-2', null, ['TI-101']),
    ).resolves.toBe('art-2')
  })

  it('refuses a CSV source with no file, by name', async () => {
    await expect(
      ensureBronzeArtifactId(ctx([NO_FILE]), 'draft-3', null, ['TI-101']),
    ).rejects.toThrow(/file/i)
    expect(datasetDraftService.materialize).not.toHaveBeenCalled()
  })
})
