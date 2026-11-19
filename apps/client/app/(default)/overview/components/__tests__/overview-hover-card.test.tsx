import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import type { DataSourceHealthRow } from '@/lib/data-source-health'

const mocks = vi.hoisted(() => ({ abnormal: [] as unknown[] }))
vi.mock('@/lib/overview-tree', () => ({
  abnormalEquipment: () => mocks.abnormal,
}))

import {
  MAX_CARD_ROWS,
  MAX_MODELS_PER_EQUIPMENT,
  MAX_SOURCE_ROWS,
  OverviewHoverCard,
  planRows,
} from '../overview-hover-card'

const workspace = {
  id: 'ws-1',
  name: 'Olefins Unit',
  ownerId: 'u',
  createdAt: '2026-11-01T00:00:00.000Z',
  updatedAt: '2026-11-01T00:00:00.000Z',
  _count: { members: 1, models: 1 },
} as never

const eq = (
  id: string,
  status: 'alarm' | 'warning' | 'offline',
  models: unknown[] = [],
) => ({ id, name: `Eq ${id}`, status, models })

const src = (over: Partial<DataSourceHealthRow>): DataSourceHealthRow => ({
  id: 's1',
  name: 'Plant PI',
  type: 'aveva',
  workspaceId: 'ws-1',
  health: 'CONNECTED',
  checkedAt: null,
  lastOkAt: null,
  fetchFailingModels: 0,
  ...over,
})

const renderCard = (
  dataSources: DataSourceHealthRow[] | null,
  failedCount = 0,
) =>
  render(
    <OverviewHoverCard
      workspace={workspace}
      equipmentList={[]}
      models={[]}
      failedCount={failedCount}
      dataSources={dataSources}
      isDark={false}
      width={380}
      style={{}}
    />,
  )

describe('OverviewHoverCard', () => {
  beforeEach(() => {
    mocks.abnormal = []
  })

  it('on a fault shows the failing sources and the model errors together, data first', () => {
    mocks.abnormal = [
      eq('1', 'alarm', [
        {
          id: 'm1',
          name: 'Quality Model B',
          status: 'alarm',
          deployFailed: false,
          monitoringReason: 'SOURCE_UNREACHABLE',
        },
        {
          id: 'm2',
          name: 'Soft Sensor C',
          status: 'alarm',
          deployFailed: true,
          monitoringReason: null,
        },
      ]),
    ]
    renderCard(
      [
        src({ health: 'CONNECTION_FAILED' }),
        src({ id: 's2', name: 'Lab SQL', health: 'CONNECTED' }),
      ],
      1,
    )

    expect(screen.getByText('1 not delivering')).toBeTruthy()
    expect(screen.getByText('Connection failed')).toBeTruthy()
    // A healthy source is not a reason to interrupt a hover.
    expect(screen.queryByText('Lab SQL')).toBeNull()
    expect(screen.queryByText('Connected')).toBeNull()
    expect(
      screen.getByText('Click the plant for every data source'),
    ).toBeTruthy()
    expect(screen.getByText('Quality Model B')).toBeTruthy()
    expect(screen.getByText('failed')).toBeTruthy()
    expect(screen.getByText('source unreachable')).toBeTruthy()
    expect(screen.getByText('1 model deploy failed')).toBeTruthy()

    const text = document.body.textContent ?? ''
    expect(text.indexOf('Data sources')).toBeLessThan(
      text.indexOf('Equipment & models'),
    )
  })

  it('reads at 12px, not the old 10px', () => {
    mocks.abnormal = [eq('1', 'alarm')]
    renderCard([src({ health: 'CONNECTION_FAILED' })])
    const row = screen.getByText('Plant PI')
    expect(row.className).toContain('text-xs')
    expect(row.className).not.toContain('text-[10px]')
    expect(screen.getByText('Eq 1').className).toContain('text-xs')
  })

  it('shows no data section at all unless a source is not delivering', () => {
    for (const sources of [
      [src({ health: 'CONNECTED' })],
      [src({ health: 'NOT_MONITORED' }), src({ id: 's2', health: 'UNKNOWN' })],
      [],
      null,
    ]) {
      const { unmount } = renderCard(sources)
      expect(screen.queryByText('Data sources')).toBeNull()
      expect(screen.queryByText(/not delivering/)).toBeNull()
      expect(screen.queryByText('Not monitored')).toBeNull()
      expect(screen.queryByText('Not checked yet')).toBeNull()
      expect(screen.queryByText('No live data source to check')).toBeNull()
      unmount()
    }
  })

  it('a fault among healthy and idle sources lists only the faulty one', () => {
    renderCard([
      src({
        id: 'a',
        name: 'Plant PI',
        health: 'FETCH_FAILED',
        fetchFailingModels: 2,
      }),
      src({ id: 'b', name: 'Lab SQL', health: 'CONNECTED' }),
      src({ id: 'c', name: 'Old PI', health: 'NOT_MONITORED' }),
    ])
    expect(screen.getByText('Plant PI')).toBeTruthy()
    expect(screen.getByText('Cannot fetch data')).toBeTruthy()
    expect(screen.getByText("2 models can't read from it")).toBeTruthy()
    expect(screen.queryByText('Lab SQL')).toBeNull()
    expect(screen.queryByText('Old PI')).toBeNull()
  })

  it('limits the rows (the card cannot scroll) and says how many it left out', () => {
    mocks.abnormal = Array.from({ length: MAX_CARD_ROWS + 3 }, (_, i) =>
      eq(String(i), 'alarm'),
    )
    renderCard(
      Array.from({ length: MAX_SOURCE_ROWS + 2 }, (_, i) =>
        src({ id: `s${i}`, name: `Src ${i}`, health: 'CONNECTION_FAILED' }),
      ),
    )
    expect(screen.getAllByText(/^Eq \d+$/)).toHaveLength(MAX_CARD_ROWS)
    expect(screen.getByText('+3 more equipment')).toBeTruthy()
    expect(screen.getAllByText(/^Src \d+$/)).toHaveLength(MAX_SOURCE_ROWS)
    expect(screen.getByText('+2 more')).toBeTruthy()
  })

  it('a healthy workspace says so', () => {
    renderCard([src({})])
    expect(screen.getByText('All equipment operating normally')).toBeTruthy()
  })
})

describe('model rows count against the same budget', () => {
  const model = (id: string, name: string) => ({
    id,
    name,
    status: 'alarm',
    deployFailed: false,
    monitoringReason: null,
  })

  it('caps the models under one equipment and says how many it left out', () => {
    mocks.abnormal = [
      eq(
        '1',
        'alarm',
        Array.from({ length: MAX_MODELS_PER_EQUIPMENT + 2 }, (_, i) =>
          model(`m${i}`, `Model ${i}`),
        ),
      ),
    ]
    renderCard([])
    expect(screen.getAllByText(/^Model \d+$/)).toHaveLength(
      MAX_MODELS_PER_EQUIPMENT,
    )
    expect(screen.getByText('+2 more models')).toBeTruthy()
  })

  it('a card full of equipment with models still stays inside the row budget', () => {
    mocks.abnormal = Array.from({ length: 8 }, (_, i) =>
      eq(
        String(i),
        'alarm',
        [0, 1, 2].map(k => model(`m${i}-${k}`, `Model ${i}-${k}`)),
      ),
    )
    renderCard([])
    const rows =
      screen.queryAllByText(/^Eq \d+$/).length +
      screen.queryAllByText(/^Model \d+-\d+$/).length
    expect(rows).toBeLessThanOrEqual(MAX_CARD_ROWS)
    expect(screen.getByText(/more equipment/)).toBeTruthy()
  })
})

describe('planRows', () => {
  it('an equipment row costs 1 and each of its models 1 more', () => {
    // Budget 5: eq(2 models)=3, eq(2 models) gets 1 + 1 of its models.
    expect(planRows([[2, 2]], 5, 3)).toEqual([[{ models: 2 }, { models: 1 }]])
  })

  it('never shows more models than the per-equipment cap, nor than are left', () => {
    expect(planRows([[9]], 20, 3)).toEqual([[{ models: 3 }]])
    expect(planRows([[1]], 20, 3)).toEqual([[{ models: 1 }]])
  })

  it('spends the budget worst group first and stops when it is gone', () => {
    expect(planRows([[0, 0], [0], [0]], 3, 3)).toEqual([
      [{ models: 0 }, { models: 0 }],
      [{ models: 0 }],
      [],
    ])
    expect(planRows([[1]], 0, 3)).toEqual([[]])
  })
})
