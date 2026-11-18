import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import type { DataSourceHealthRow } from '@/lib/data-source-health'

const mocks = vi.hoisted(() => ({
  equipment: [] as unknown[],
  sources: null as DataSourceHealthRow[] | null,
}))

vi.mock('@/hooks/workspace/use-workspace-by', () => ({
  useWorkspace: () => ({
    workspace: { id: 'ws-1', name: 'Olefins Unit' },
    loading: false,
  }),
}))
vi.mock('@/hooks/workspace/use-workspace-equipment', () => ({
  useWorkspaceEquipment: () => ({
    equipmentList: mocks.equipment,
    loading: false,
  }),
}))
vi.mock('@/hooks/use-data-source-health', () => ({
  useDataSourceHealth: () => mocks.sources,
}))

vi.mock('@/components/data-source/data-source-impact-dialog', () => ({
  DataSourceImpactDialog: ({ sourceId }: { sourceId: string | null }) =>
    sourceId ? <div data-testid="impact-dialog">{sourceId}</div> : null,
}))
vi.mock('../daily-summary-panel', () => ({
  DailySummaryPanel: ({
    query,
  }: {
    query: { period: string; anchor?: string; modelIds: string[] }
  }) => (
    <div data-testid="daily-panel">
      {query.period}:{query.anchor ?? 'latest'}:{query.modelIds.join(',')}
    </div>
  ),
}))

import { WorkspaceAlertsContent } from '../workspace-alerts-content'

const source = (over: Partial<DataSourceHealthRow>): DataSourceHealthRow => ({
  id: 's1',
  name: 'Plant PI',
  type: 'aveva',
  workspaceId: 'ws-1',
  health: 'CONNECTION_FAILED',
  checkedAt: '2026-11-16T03:00:00.000Z',
  lastOkAt: null,
  fetchFailingModels: 0,
  ...over,
})

const sensor = {
  id: 'n1',
  data: { name: 'TI-101', type: 'sensor', status: 'alarm' },
}

describe('WorkspaceAlertsContent — data sources', () => {
  beforeEach(() => {
    mocks.equipment = []
    mocks.sources = null
  })

  it('lists this workspace’s failing sources, with the words, ahead of equipment', () => {
    mocks.equipment = [sensor]
    mocks.sources = [
      source({}),
      source({
        id: 's2',
        name: 'Lab SQL',
        health: 'FETCH_FAILED',
        fetchFailingModels: 2,
      }),
    ]
    render(<WorkspaceAlertsContent workspaceId="ws-1" />)

    expect(screen.getByText('2 data issues')).toBeTruthy()
    expect(screen.getByText('Plant PI')).toBeTruthy()
    expect(screen.getByText('Connection failed')).toBeTruthy()
    expect(screen.getByText('Lab SQL')).toBeTruthy()
    expect(screen.getByText('Cannot fetch data')).toBeTruthy()
    expect(screen.getByText("2 models can't read from it")).toBeTruthy()
    // The equipment table is still there.
    expect(screen.getByText('TI-101')).toBeTruthy()
    // Sources first: the section comes before the equipment name.
    const text = document.body.textContent ?? ''
    expect(text.indexOf('Plant PI')).toBeLessThan(text.indexOf('TI-101'))
  })

  it('ignores other workspaces’ sources and healthy ones', () => {
    mocks.sources = [
      source({ workspaceId: 'ws-2' }),
      source({ id: 's3', health: 'CONNECTED' }),
    ]
    render(<WorkspaceAlertsContent workspaceId="ws-1" />)
    expect(screen.queryByText('Plant PI')).toBeNull()
    expect(screen.getByText('No active alerts')).toBeTruthy()
  })

  it('a failing source alone is not "all systems normal"', () => {
    mocks.sources = [source({})]
    render(<WorkspaceAlertsContent workspaceId="ws-1" />)
    expect(screen.queryByText('No active alerts')).toBeNull()
    expect(screen.getByText('1 data issue')).toBeTruthy()
  })

  it('renders the equipment page as before while sources are still loading', () => {
    mocks.equipment = [sensor]
    mocks.sources = null
    render(<WorkspaceAlertsContent workspaceId="ws-1" />)
    expect(screen.getByText('TI-101')).toBeTruthy()
    expect(screen.queryByText(/data issue/)).toBeNull()
  })
})

describe('WorkspaceAlertsContent — tabs', () => {
  beforeEach(() => {
    mocks.equipment = [sensor]
    mocks.sources = [source({})]
  })

  it('opens on the live list, with the equipment', () => {
    render(<WorkspaceAlertsContent workspaceId="ws-1" />)
    expect(screen.getByText('TI-101')).toBeTruthy()
    expect(screen.queryByTestId('daily-panel')).toBeNull()
    expect(
      screen.getByRole('link', { name: 'Live' }).getAttribute('aria-current'),
    ).toBe('page')
  })

  it('?tab=summary shows the summary for the URL’s view INSTEAD of the live list', () => {
    render(
      <WorkspaceAlertsContent
        workspaceId="ws-1"
        tab="summary"
        params={{ period: 'week', anchor: '2026-11-11', modelIds: 'm1,m2' }}
      />,
    )
    expect(screen.getByTestId('daily-panel').textContent).toBe(
      'week:2026-11-11:m1,m2',
    )
    expect(screen.queryByText('TI-101')).toBeNull()
    expect(screen.queryByText('Plant PI')).toBeNull()
    const daily = screen.getByRole('link', { name: 'Summary' })
    expect(daily.getAttribute('aria-current')).toBe('page')
    expect(daily.getAttribute('href')).toBe(
      '/workspaces/ws-1/alerts?tab=summary',
    )
  })

  it('an older Bell link (?tab=daily&date=) opens that day', () => {
    render(
      <WorkspaceAlertsContent
        workspaceId="ws-1"
        tab="daily"
        params={{ date: '2026-11-11' }}
      />,
    )
    expect(screen.getByTestId('daily-panel').textContent).toBe(
      'day:2026-11-11:',
    )
  })

  it('an unknown tab falls back to the live list', () => {
    render(<WorkspaceAlertsContent workspaceId="ws-1" tab="whatever" />)
    expect(screen.getByText('TI-101')).toBeTruthy()
  })
})

describe('WorkspaceAlertsContent — source details', () => {
  it('the arrow on a failing source opens its tags and models', () => {
    mocks.equipment = []
    mocks.sources = [source({})]
    render(<WorkspaceAlertsContent workspaceId="ws-1" />)
    expect(screen.queryByTestId('impact-dialog')).toBeNull()
    fireEvent.click(
      screen.getByRole('button', {
        name: /view tags and models for plant pi/i,
      }),
    )
    expect(screen.getByTestId('impact-dialog').textContent).toBe('s1')
  })
})
