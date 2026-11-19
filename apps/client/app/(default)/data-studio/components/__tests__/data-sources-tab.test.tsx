import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import type { StudioSource } from '@/hooks/dataset/use-data-studio'

vi.mock('@/components/data-source/data-source-impact-dialog', () => ({
  DataSourceImpactDialog: ({
    sourceId,
    onOpenChange,
  }: {
    sourceId: string | null
    onOpenChange: (open: boolean) => void
  }) =>
    sourceId ? (
      <div data-testid="impact-dialog">
        {sourceId}
        <button onClick={() => onOpenChange(false)}>close</button>
      </div>
    ) : null,
}))

import { DataSourcesTab } from '../data-sources-tab'

const source = (id: string, name: string): StudioSource =>
  ({
    id,
    name,
    type: 'aveva',
    host: 'pi.example',
    dbName: '',
    username: 'svc',
    status: 'online',
    lastUsed: 'today',
    createdBy: 'Ada',
    canManage: true,
  }) as unknown as StudioSource

const detailsButton = (i: number): HTMLElement => {
  const button = screen.getAllByRole('button', { name: 'View details' })[i]
  if (!button) throw new Error(`no View details button at ${i}`)
  return button
}

const renderTab = () =>
  render(
    <DataSourcesTab
      loading={false}
      filteredSources={[source('s1', 'Plant PI'), source('s2', 'Lab PI')]}
      hasFilter={false}
      onEditSource={vi.fn()}
      onDeleteSource={vi.fn()}
      onAddConnection={vi.fn()}
    />,
  )

describe('DataSourcesTab — View details', () => {
  it('each card has a View details button that opens that source', () => {
    renderTab()
    expect(screen.queryByTestId('impact-dialog')).toBeNull()
    fireEvent.click(detailsButton(1))
    expect(screen.getByTestId('impact-dialog').textContent).toContain('s2')
  })

  it('clicking the card itself opens it too (there is nothing to select here)', () => {
    renderTab()
    fireEvent.click(screen.getByText('Plant PI'))
    expect(screen.getByTestId('impact-dialog').textContent).toContain('s1')
  })

  it('closing the dialog clears it', () => {
    renderTab()
    fireEvent.click(detailsButton(0))
    fireEvent.click(screen.getByRole('button', { name: 'close' }))
    expect(screen.queryByTestId('impact-dialog')).toBeNull()
  })

  it('View details does not also trigger edit or delete', () => {
    const onEdit = vi.fn()
    render(
      <DataSourcesTab
        loading={false}
        filteredSources={[source('s1', 'Plant PI')]}
        hasFilter={false}
        onEditSource={onEdit}
        onDeleteSource={vi.fn()}
        onAddConnection={vi.fn()}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: 'View details' }))
    expect(onEdit).not.toHaveBeenCalled()
  })
})
