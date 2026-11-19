import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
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
  DataSourceImpactDialog: () => null,
}))
vi.mock('../daily-summary-panel', () => ({ DailySummaryPanel: () => null }))

import { WorkspaceAlertsContent } from '../workspace-alerts-content'

const node = (id: string, name: string, status: string) => ({
  id,
  data: { name, type: 'sensor', status },
})

describe('WorkspaceAlertsContent — ?nodeId= (one equipment)', () => {
  beforeEach(() => {
    mocks.equipment = [
      node('n1', 'TI-101', 'alarm'),
      node('n2', 'FI-205', 'warning'),
      node('n3', 'PI-330', 'normal'),
    ]
    mocks.sources = [
      {
        id: 's1',
        name: 'Plant PI',
        type: 'aveva',
        workspaceId: 'ws-1',
        health: 'CONNECTION_FAILED',
        checkedAt: '2026-11-16T03:00:00.000Z',
        lastOkAt: null,
        fetchFailingModels: 0,
      },
    ]
  })

  it('narrows the list to that equipment, says so, and offers Show all', () => {
    render(
      <WorkspaceAlertsContent workspaceId="ws-1" params={{ nodeId: 'n2' }} />,
    )
    expect(screen.getByText('Showing alerts for')).toBeTruthy()
    // The chip names it; the table has just that row.
    expect(screen.getAllByText('FI-205').length).toBeGreaterThan(0)
    expect(screen.queryByText('TI-101')).toBeNull()
    expect(
      screen.getByRole('link', { name: 'Show all' }).getAttribute('href'),
    ).toBe('/workspaces/ws-1/alerts')
  })

  it('data sources step aside while filtered, and come back without it', () => {
    const { unmount } = render(
      <WorkspaceAlertsContent workspaceId="ws-1" params={{ nodeId: 'n1' }} />,
    )
    expect(screen.queryByText('Plant PI')).toBeNull()
    unmount()
    render(<WorkspaceAlertsContent workspaceId="ws-1" />)
    expect(screen.getByText('Plant PI')).toBeTruthy()
    expect(screen.getByText('TI-101')).toBeTruthy()
    expect(screen.getByText('FI-205')).toBeTruthy()
  })

  it('an equipment that has since recovered says so instead of an empty table', () => {
    render(
      <WorkspaceAlertsContent workspaceId="ws-1" params={{ nodeId: 'n3' }} />,
    )
    expect(screen.getByText('No active alert for PI-330')).toBeTruthy()
    expect(screen.getByText(/may have recovered/)).toBeTruthy()
  })

  it('an unknown id falls back to a generic name, never crashes', () => {
    render(
      <WorkspaceAlertsContent workspaceId="ws-1" params={{ nodeId: 'zzz' }} />,
    )
    expect(screen.getByText('No active alert for this equipment')).toBeTruthy()
  })
})
