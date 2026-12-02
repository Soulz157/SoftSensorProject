import { describe, it, expect, vi } from 'vitest'
import { fireEvent, render, within } from '@testing-library/react'
import { EquipmentDetailPanel } from '../equipment-detail-panel'
import type { CanvasNode } from '@/services/canvas'
import type { WorkspacePlant } from '@/types'

const mockNode: CanvasNode = {
  id: 'n1',
  workspaceId: 'ws1',
  planId: 'plant1',
  data: { name: 'CNC-001', type: 'machine', status: 'alarm', x: 100, y: 100 },
  models: [
    { id: 'm1', name: 'AnomalyDetect v2', data: null, nodesId: 'n1' },
    { id: 'm2', name: 'VibrationFFT', data: null, nodesId: 'n1' },
  ],
  createdAt: '2026-06-08T00:00:00Z',
  updatedAt: '2026-06-08T00:00:00Z',
}

const mockPlant: WorkspacePlant = {
  id: 'plant1',
  workspaceId: 'ws1',
  name: 'Plant Alpha',
  status: 'warning',
  nodeCount: 4,
  alarmCount: 1,
  createdAt: '2026-06-08T00:00:00Z',
  updatedAt: '2026-06-08T00:00:00Z',
}

describe('EquipmentDetailPanel', () => {
  it('renders nothing when no node and no plan selected', () => {
    const { container } = render(
      <EquipmentDetailPanel
        viewMode="equipment"
        equipment={null}
        plan={mockPlant}
        workspaceId={null}
        onClose={() => {}}
      />,
    )
    expect(container.firstChild).toBeNull()
  })

  it('shows plant details in plant mode', () => {
    const { getByText } = render(
      <EquipmentDetailPanel
        viewMode="plants"
        equipment={null}
        plan={mockPlant}
        workspaceId="ws1"
        onClose={() => {}}
      />,
    )
    expect(getByText('Plant Alpha')).not.toBeNull()
    expect(getByText(/view equipment/i)).not.toBeNull()
  })

  it('shows node name when node selected', () => {
    const { getByText } = render(
      <EquipmentDetailPanel
        viewMode="equipment"
        equipment={mockNode}
        plan={mockPlant}
        workspaceId="ws1"
        onClose={() => {}}
      />,
    )
    expect(getByText('CNC-001')).not.toBeNull()
  })

  it('shows AI model names', () => {
    const { getByText } = render(
      <EquipmentDetailPanel
        viewMode="equipment"
        equipment={mockNode}
        plan={mockPlant}
        workspaceId="ws1"
        onClose={() => {}}
      />,
    )
    expect(getByText('AnomalyDetect v2')).not.toBeNull()
    expect(getByText('VibrationFFT')).not.toBeNull()
  })

  it('reads an alarming node as Abnormal (the one binary rule), never "alarm"', () => {
    const { getAllByText } = render(
      <EquipmentDetailPanel
        viewMode="equipment"
        equipment={mockNode}
        plan={mockPlant}
        workspaceId="ws1"
        onClose={() => {}}
      />,
    )
    expect(getAllByText('Abnormal').length).toBeGreaterThan(0)
  })

  it('a normal node reads Normal, and offline reads Normal too (rule: offline is not Abnormal)', () => {
    for (const status of ['normal', 'offline']) {
      const node = {
        ...mockNode,
        data: { ...mockNode.data, status },
      } as unknown as CanvasNode
      const { queryAllByText, unmount } = render(
        <EquipmentDetailPanel
          viewMode="equipment"
          equipment={node}
          plan={mockPlant}
          workspaceId="ws1"
          onClose={() => {}}
        />,
      )
      expect(queryAllByText('Normal').length).toBeGreaterThan(0)
      expect(queryAllByText('Abnormal')).toHaveLength(0)
      unmount()
    }
  })

  it('a normal node carrying an abnormal model reads Abnormal, with the reason', () => {
    const node = {
      ...mockNode,
      data: { ...mockNode.data, status: 'normal' },
    } as unknown as CanvasNode
    const { getAllByText, getByText } = render(
      <EquipmentDetailPanel
        viewMode="equipment"
        equipment={node}
        plan={mockPlant}
        workspaceId="ws1"
        abnormalModelEquipmentIds={new Set([node.id])}
        onClose={() => {}}
      />,
    )
    expect(getAllByText('Abnormal').length).toBeGreaterThan(0)
    expect(getByText('A model on this equipment is abnormal')).not.toBeNull()
  })

  it('an equipment that is itself Abnormal links to ITS alerts; a Normal one does not', () => {
    const abnormal = render(
      <EquipmentDetailPanel
        viewMode="equipment"
        equipment={mockNode}
        plan={mockPlant}
        workspaceId="ws1"
        onClose={() => {}}
      />,
    )
    expect(
      abnormal
        .getByRole('link', { name: /view alerts for this equipment/i })
        .getAttribute('href'),
    ).toBe(`/workspaces/ws1/alerts?nodeId=${mockNode.id}`)
    abnormal.unmount()

    const normalNode = {
      ...mockNode,
      data: { ...mockNode.data, status: 'normal' },
    } as unknown as CanvasNode
    const normal = render(
      <EquipmentDetailPanel
        viewMode="equipment"
        equipment={normalNode}
        plan={mockPlant}
        workspaceId="ws1"
        onClose={() => {}}
      />,
    )
    expect(
      normal.queryByRole('link', { name: /view alerts for this equipment/i }),
    ).toBeNull()
  })

  it('has no "Acknowledge Alarm" button — it had no handler', () => {
    const { queryByText } = render(
      <EquipmentDetailPanel
        viewMode="equipment"
        equipment={mockNode}
        plan={mockPlant}
        workspaceId="ws1"
        onEditClick={() => {}}
        onClose={() => {}}
      />,
    )
    expect(queryByText(/acknowledge/i)).toBeNull()
  })

  it('draws no blur and no fading surface, and no all-caps or bold headings', () => {
    const { container } = render(
      <EquipmentDetailPanel
        viewMode="equipment"
        equipment={mockNode}
        plan={mockPlant}
        workspaceId="ws1"
        onClose={() => {}}
      />,
    )
    const html = container.innerHTML
    expect(html).not.toMatch(/backdrop-blur/)
    expect(html).not.toMatch(/uppercase/)
    expect(html).not.toMatch(/font-bold/)
    expect(html).not.toMatch(/text-\[1[01]px\]|text-\[9px\]/)
  })

  // MODEL-SERVE-001-T22. DEPLOY_DOT/DEPLOY_LABEL were keyed `failed` while
  // the wire sends `error`, so a failing model missed both lookups and took
  // the green `?? 'bg-emerald-500'` / `?? 'text-emerald-500'` fallbacks —
  // the word "error" rendered in the healthy colour. A silent fall-through,
  // so the assertion has to be on the painted class, not the map.
  it('a failing model reads "Deploy Failed" in red, as on the Overview — never green', () => {
    const failingNode: CanvasNode = {
      ...mockNode,
      models: [
        {
          id: 'm1',
          name: 'AnomalyDetect v2',
          data: { deployStatus: 'error' },
          nodesId: 'n1',
        },
      ],
    } as unknown as CanvasNode

    const { getByText } = render(
      <EquipmentDetailPanel
        viewMode="equipment"
        equipment={failingNode}
        plan={mockPlant}
        workspaceId="ws1"
        onClose={() => {}}
      />,
    )
    const badge = getByText('Deploy Failed')
    expect(badge.className).toContain('text-red-700')
    expect(badge.className).not.toContain('emerald')
  })

  it('each model shows the Overview reading from modelStatusById: dot and word', () => {
    const node = {
      ...mockNode,
      models: [
        { id: 'm1', name: 'Alpha', data: {}, nodesId: 'n1' },
        { id: 'm2', name: 'Beta', data: {}, nodesId: 'n1' },
        { id: 'm3', name: 'Gamma', data: {}, nodesId: 'n1' },
        { id: 'm4', name: 'Delta', data: {}, nodesId: 'n1' },
      ],
    } as unknown as CanvasNode
    const { getByText, container } = render(
      <EquipmentDetailPanel
        viewMode="equipment"
        equipment={node}
        plan={mockPlant}
        workspaceId="ws1"
        modelStatusById={
          new Map([
            ['m1', { status: 'normal', deployFailed: false }],
            ['m2', { status: 'alarm', deployFailed: false }],
            ['m3', { status: 'offline', deployFailed: false }],
          ])
        }
        onClose={() => {}}
      />,
    )
    const row = (name: string) => getByText(name).closest('a') as HTMLElement
    expect(row('Alpha').textContent).toContain('normal')
    expect(row('Beta').textContent).toContain('alarm')
    expect(row('Gamma').textContent).toContain('offline')
    // A model the list payload does not carry: no claim, never "active".
    expect(row('Delta').textContent).toContain('—')
    expect(container.textContent).not.toMatch(/active/)
  })

  // MODEL-SERVE-025. The canvas is gone; Edit and Delete live here instead.
  it('links nowhere near the removed canvas', () => {
    const { container } = render(
      <EquipmentDetailPanel
        viewMode="equipment"
        equipment={mockNode}
        plan={mockPlant}
        workspaceId="ws1"
        onClose={() => {}}
      />,
    )
    expect(container.querySelector('a[href*="/canvas"]')).toBeNull()
  })

  it('offers Edit, and Delete only after a confirm', () => {
    const onEditClick = vi.fn()
    const onDeleteClick = vi.fn()
    const { getByRole } = render(
      <EquipmentDetailPanel
        viewMode="equipment"
        equipment={mockNode}
        plan={mockPlant}
        workspaceId="ws1"
        onEditClick={onEditClick}
        onDeleteClick={onDeleteClick}
        onClose={() => {}}
      />,
    )
    fireEvent.click(getByRole('button', { name: /edit/i }))
    expect(onEditClick).toHaveBeenCalledWith(mockNode)

    fireEvent.click(getByRole('button', { name: /^delete$/i }))
    expect(onDeleteClick).not.toHaveBeenCalled()
    fireEvent.click(
      within(getByRole('alertdialog')).getByRole('button', {
        name: /^delete$/i,
      }),
    )
    expect(onDeleteClick).toHaveBeenCalledWith(mockNode)
  })
})
