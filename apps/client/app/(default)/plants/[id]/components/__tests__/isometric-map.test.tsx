import { describe, it, expect, vi } from 'vitest'
import { fireEvent, render } from '@testing-library/react'
import { IsometricMap } from '../isometric-map'
import type { CanvasNode } from '@/services/canvas'
import type { ZoneItem } from '@/lib/isomatric'

const mockZones: ZoneItem[] = [
  {
    id: 'ws1',
    name: 'Zone A',
    color: 'blue',
  },
  {
    id: 'ws2',
    name: 'Zone B',
    color: 'emerald',
  },
]

const mockNodes: CanvasNode[] = [
  {
    id: 'n1',
    workspaceId: 'ws1',
    planId: 'plan1',
    data: { name: 'CNC-001', type: 'machine', status: 'alarm', x: 100, y: 100 },
    models: [],
    createdAt: '',
    updatedAt: '',
  },
  {
    id: 'n2',
    workspaceId: 'ws1',
    planId: 'plan1',
    data: {
      name: 'SENSOR-01',
      type: 'sensor',
      status: 'normal',
      x: 200,
      y: 200,
    },
    models: [],
    createdAt: '',
    updatedAt: '',
  },
  {
    id: 'n3',
    workspaceId: 'ws2',
    planId: 'plan2',
    data: {
      name: 'RX-01',
      type: 'reactor',
      status: 'normal',
      x: 100,
      y: 100,
    },
    models: [],
    createdAt: '',
    updatedAt: '',
  },
]

describe('IsometricMap', () => {
  it('renders an SVG element', () => {
    const { container } = render(
      <IsometricMap
        zones={mockZones}
        equipmentList={mockNodes}
        zoneEquipmentKey="workspaceId"
        selectedZoneId={null}
        selectedEquipmentId={null}
        onEquipmentClick={vi.fn()}
      />,
    )
    expect(container.querySelector('svg')).not.toBeNull()
  })

  // The two label layers are MUTUALLY EXCLUSIVE by view mode: zone names
  // render in `plants`, per-node HUD tags in `equipment`. A render with no
  // `viewMode` draws neither, so each case below passes the mode whose
  // labels it is about.
  it('renders a zone label for each workspace', () => {
    const { getByText } = render(
      <IsometricMap
        zones={mockZones}
        equipmentList={mockNodes}
        zoneEquipmentKey="workspaceId"
        selectedZoneId={null}
        selectedEquipmentId={null}
        onEquipmentClick={vi.fn()}
        viewMode="plants"
      />,
    )
    // As typed, not forced to capitals (Label: not uppercase).
    expect(getByText('Zone A')).not.toBeNull()
    expect(getByText('Zone B')).not.toBeNull()
  })

  it('zones are keyboard-operable: focusable buttons that select on Enter', () => {
    const onZoneSelect = vi.fn()
    const { getAllByRole } = render(
      <IsometricMap
        zones={mockZones}
        equipmentList={mockNodes}
        zoneEquipmentKey="workspaceId"
        selectedZoneId={null}
        selectedEquipmentId={null}
        onEquipmentClick={vi.fn()}
        onZoneSelect={onZoneSelect}
        viewMode="plants"
      />,
    )
    const zone = getAllByRole('button', { name: /Zone A/ })[0]!
    expect(zone.getAttribute('tabindex')).toBe('0')
    fireEvent.keyDown(zone, { key: 'Enter' })
    expect(onZoneSelect).toHaveBeenCalledWith(mockZones[0]!.id)
  })

  it('says what a click and a double-click do', () => {
    const { getByText } = render(
      <IsometricMap
        zones={mockZones}
        equipmentList={mockNodes}
        zoneEquipmentKey="workspaceId"
        selectedZoneId={null}
        selectedEquipmentId={null}
        onEquipmentClick={vi.fn()}
        viewMode="plants"
      />,
    )
    expect(getByText(/double-click to open it/)).not.toBeNull()
  })

  it('the HUD reads status as a word with its dot, in mixed case, on a plain card', () => {
    const { container, getByText } = render(
      <IsometricMap
        zones={mockZones}
        equipmentList={mockNodes}
        zoneEquipmentKey="workspaceId"
        selectedZoneId={null}
        selectedEquipmentId={null}
        onEquipmentClick={vi.fn()}
        viewMode="plants"
      />,
    )
    const hud = getByText('System Status').parentElement as HTMLElement
    // The card's own surface and type, not the 3D floor art around it.
    expect(hud.className).toMatch(/bg-card/)
    expect(hud.className).toMatch(/ring-1/)
    expect(hud.className).not.toMatch(/border|zinc|bg-white/)
    expect(hud.innerHTML).not.toMatch(/uppercase|font-bold/)
    expect(container.querySelector('[class*="backdrop-blur"]')).toBeNull()
  })

  it('renders an EquipmentMachine for each piece of equipment', () => {
    const { getByText } = render(
      <IsometricMap
        zones={mockZones}
        equipmentList={mockNodes}
        zoneEquipmentKey="workspaceId"
        selectedZoneId={null}
        selectedEquipmentId={null}
        onEquipmentClick={vi.fn()}
        viewMode="equipment"
      />,
    )
    expect(getByText('CNC-001')).not.toBeNull()
    expect(getByText('SENSOR-01')).not.toBeNull()
    expect(getByText('RX-01')).not.toBeNull()
  })

  it('calls onNodeClick with nodeId when node is clicked', async () => {
    const onNodeClick = vi.fn()
    const { getByText } = render(
      <IsometricMap
        zones={mockZones}
        equipmentList={mockNodes}
        zoneEquipmentKey="workspaceId"
        selectedZoneId={null}
        selectedEquipmentId={null}
        onEquipmentClick={onNodeClick}
        viewMode="equipment"
      />,
    )
    getByText('CNC-001')
      .closest('g')!
      .dispatchEvent(new MouseEvent('click', { bubbles: true }))
    expect(onNodeClick).toHaveBeenCalledWith('n1')
  })

  describe('zoom, fit and legend', () => {
    const map = () =>
      render(
        <IsometricMap
          zones={mockZones}
          equipmentList={mockNodes}
          zoneEquipmentKey="workspaceId"
          selectedZoneId={null}
          selectedEquipmentId={null}
          onEquipmentClick={vi.fn()}
          viewMode="plants"
        />,
      )
    const scene = (c: HTMLElement) =>
      c.querySelector('svg > g')?.getAttribute('transform') ?? ''

    it('names the dot colours: a Normal / Abnormal legend', () => {
      const { getByRole } = map()
      const legend = getByRole('list', { name: 'Status legend' })
      expect(legend.textContent).toContain('Normal')
      expect(legend.textContent).toContain('Abnormal')
    })

    it('zooms in and out, and Fit view brings it back', () => {
      const { container, getByRole } = map()
      const fit = getByRole('button', { name: 'Fit view' }) as HTMLButtonElement
      // Nothing to fit at the start.
      expect(fit.disabled).toBe(true)
      expect(scene(container)).toContain('scale(1)')

      fireEvent.click(getByRole('button', { name: 'Zoom in' }))
      expect(scene(container)).toContain('scale(1.25)')
      expect(fit.disabled).toBe(false)

      fireEvent.click(getByRole('button', { name: 'Zoom out' }))
      fireEvent.click(getByRole('button', { name: 'Zoom out' }))
      expect(scene(container)).toContain('scale(0.8)')

      fireEvent.click(fit)
      expect(scene(container)).toContain('scale(1)')
      expect(fit.disabled).toBe(true)
    })

    it('stops at the zoom limits', () => {
      const { getByRole } = map()
      const inBtn = getByRole('button', {
        name: 'Zoom in',
      }) as HTMLButtonElement
      for (let i = 0; i < 10; i++) fireEvent.click(inBtn)
      expect(inBtn.disabled).toBe(true)
    })
  })
})
