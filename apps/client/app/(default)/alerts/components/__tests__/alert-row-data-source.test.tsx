import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import { TooltipProvider } from '@/components/ui/tooltip'
import { Table, TableBody } from '@/components/ui/table'
import type { AlertRow as AlertRowData } from '@/lib/alerts'
import { AlertRow } from '../alert-row'
import { AlertsKpiCards } from '../alerts-kpi-cards'

const row: AlertRowData = {
  id: 'src-1',
  kind: 'data-source',
  equipmentName: null,
  modelName: null,
  sourceName: 'Plant PI',
  workspaceId: 'ws-1',
  workspaceName: 'Olefins Unit',
  plantName: null,
  typeLabel: 'Cannot fetch data',
  typeName: 'Data source',
  status: 'data',
  detail: "Data source: Cannot fetch data — 2 models can't read from it",
  detailError: null,
  failureReason: null,
  monitoringReason: null,
  href: '/data-sources',
  timestamp: '2026-11-16T03:00:00.000Z',
}

const renderRow = (r: AlertRowData) =>
  render(
    <TooltipProvider>
      <Table>
        <TableBody>
          <AlertRow row={r} />
        </TableBody>
      </Table>
    </TooltipProvider>,
  )

describe('AlertRow — data source', () => {
  it('names the source, says what is wrong, and links to the sources page', () => {
    renderRow(row)
    expect(screen.getByText('Data issue')).toBeTruthy()
    expect(screen.getByText('Plant PI')).toBeTruthy()
    expect(screen.getByText('Data source')).toBeTruthy()
    expect(screen.getByText('Olefins Unit')).toBeTruthy()
    expect(
      screen.getByRole('link', { name: /view details/i }).getAttribute('href'),
    ).toBe('/data-sources')
  })

  it('has nothing to expand (no model reason behind it)', () => {
    renderRow(row)
    expect(document.querySelector('tr.cursor-pointer')).toBeNull()
  })

  it('a row with no check time yet renders blank, not a crash', () => {
    renderRow({ ...row, timestamp: '' })
    expect(screen.getByText('Plant PI')).toBeTruthy()
  })
})

describe('AlertsKpiCards — data issues', () => {
  it('shows a Data issues card only when there are some', () => {
    const none = { data: 0, failed: 0, alert: 1, offline: 0, warning: 0 }
    const { rerender } = render(<AlertsKpiCards counts={none} />)
    expect(screen.queryByText('Data issues')).toBeNull()

    rerender(<AlertsKpiCards counts={{ ...none, data: 2 }} />)
    expect(screen.getByText('Data issues')).toBeTruthy()
    expect(screen.getByText('2')).toBeTruthy()
  })
})
