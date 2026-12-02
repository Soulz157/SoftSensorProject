import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'
import type { CanvasNode } from '@/services/canvas'
import { EquipmentGridView } from '../equipment-grid-view'

const node = (
  id: string,
  name: string,
  status: string,
  type = 'machine',
): CanvasNode =>
  ({
    id,
    workspaceId: 'w1',
    planId: 'p1',
    data: { name, type, status },
    models: [],
    createdAt: '2026-11-01T00:00:00.000Z',
    updatedAt: '2026-11-17T01:15:00.000Z',
  }) as unknown as CanvasNode

const LIST = [
  node('a', 'Boiler', 'normal'),
  node('b', 'Cracker', 'alarm'),
  node('c', 'Absorber', 'warning'),
  node('d', 'Dryer', 'offline', 'sensor'),
  node('e', 'Pump', 'normal'),
]

function setup(over: Partial<Parameters<typeof EquipmentGridView>[0]> = {}) {
  const onEquipmentClick = vi.fn()
  render(
    <EquipmentGridView
      equipmentList={LIST}
      selectedEquipmentId={null}
      onEquipmentClick={onEquipmentClick}
      failedEquipmentIds={new Set()}
      abnormalModelEquipmentIds={new Set()}
      {...over}
    />,
  )
  return { onEquipmentClick }
}

const names = () =>
  screen
    .getAllByRole('button', { pressed: false })
    .map(c => c.querySelector('p')?.textContent)
    .filter(Boolean)

describe('EquipmentGridView', () => {
  it('lists Abnormal equipment first (alarm and warning), then by name', () => {
    setup()
    // Abnormal: Absorber (warning), Cracker (alarm); Normal: Boiler, Dryer
    // (offline reads Normal), Pump.
    expect(names()).toEqual(['Absorber', 'Cracker', 'Boiler', 'Dryer', 'Pump'])
  })

  it('counts each status on the filter, offline counted as Normal', () => {
    setup()
    expect(screen.getByRole('radio', { name: 'All (5)' })).toBeInTheDocument()
    expect(
      screen.getByRole('radio', { name: 'Abnormal (2)' }),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('radio', { name: 'Normal (3)' }),
    ).toBeInTheDocument()
  })

  it('an abnormal model makes normal equipment Abnormal, in the list, the count and the card', () => {
    setup({ abnormalModelEquipmentIds: new Set(['a']) })
    expect(names()[0]).toBe('Absorber')
    expect(names()).toContain('Boiler')
    expect(
      screen.getByRole('radio', { name: 'Abnormal (3)' }),
    ).toBeInTheDocument()
  })

  it('filters by status and by name or type', () => {
    setup()
    fireEvent.click(screen.getByRole('radio', { name: 'Abnormal (2)' }))
    expect(names()).toEqual(['Absorber', 'Cracker'])
    fireEvent.click(screen.getByRole('radio', { name: 'All (5)' }))
    fireEvent.change(
      screen.getByRole('searchbox', { name: 'Search equipment' }),
      {
        target: { value: 'sensor' },
      },
    )
    expect(names()).toEqual(['Dryer'])
  })

  it('no match says so and Clear filters restores the list', () => {
    setup()
    fireEvent.change(
      screen.getByRole('searchbox', { name: 'Search equipment' }),
      {
        target: { value: 'zzz' },
      },
    )
    expect(screen.getByText('No equipment matches')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }))
    expect(names()).toHaveLength(5)
  })

  it('a card is a keyboard-operable button showing status as a word, plant time and no shadow', () => {
    const { onEquipmentClick } = setup()
    const card = screen.getAllByRole('button', { pressed: false })[1]!
    expect(card.getAttribute('tabindex')).toBe('0')
    fireEvent.keyDown(card, { key: 'Enter' })
    expect(onEquipmentClick).toHaveBeenCalledWith('b')
    expect(within(card).getByText('Abnormal')).toBeInTheDocument()
    // 17 Nov 01:15 UTC is 08:15 in Bangkok.
    expect(within(card).getByText('Updated 17 Nov 08:15')).toBeInTheDocument()
    expect(card.className).toMatch(/ring-1/)
    expect(card.className).not.toMatch(/shadow/)
  })

  it('a failed deploy is red with its own words, not amber', () => {
    setup({ failedEquipmentIds: new Set(['a']) })
    const banner = screen.getByText('Model deploy failed')
    expect(banner.className).toMatch(/text-red-700/)
    expect(banner.className).not.toMatch(/amber/)
  })

  it('an empty plant points at Add Equipment, not the removed canvas', () => {
    setup({ equipmentList: [] })
    expect(screen.getByText(/use Add Equipment/i)).toBeInTheDocument()
    expect(screen.queryByText(/canvas/i)).toBeNull()
  })

  describe('pagination', () => {
    const many = Array.from({ length: 50 }, (_, i) =>
      node(`n${i}`, `Eq ${String(i).padStart(2, '0')}`, 'normal'),
    )

    it('shows 24 per page with a range and Previous / Next', () => {
      setup({ equipmentList: many })
      expect(names()).toHaveLength(24)
      expect(screen.getByText('1–24 of 50')).toBeInTheDocument()
      expect(screen.getByText('Page 1 of 3')).toBeInTheDocument()
      expect(
        (screen.getByRole('button', { name: 'Previous' }) as HTMLButtonElement)
          .disabled,
      ).toBe(true)
      fireEvent.click(screen.getByRole('button', { name: 'Next' }))
      expect(screen.getByText('25–48 of 50')).toBeInTheDocument()
      fireEvent.click(screen.getByRole('button', { name: 'Next' }))
      expect(names()).toHaveLength(2)
      expect(screen.getByText('49–50 of 50')).toBeInTheDocument()
      expect(
        (screen.getByRole('button', { name: 'Next' }) as HTMLButtonElement)
          .disabled,
      ).toBe(true)
    })

    it('a new search starts again on page 1', () => {
      setup({ equipmentList: many })
      fireEvent.click(screen.getByRole('button', { name: 'Next' }))
      expect(screen.getByText('Page 2 of 3')).toBeInTheDocument()
      fireEvent.change(
        screen.getByRole('searchbox', { name: 'Search equipment' }),
        {
          target: { value: 'Eq 1' },
        },
      )
      expect(screen.queryByText(/Page \d of/)).toBeNull() // 10 matches (Eq 10–19): one page
      expect(names()).toHaveLength(10)
    })

    it('no pager when everything fits', () => {
      setup()
      expect(
        screen.queryByRole('navigation', { name: 'Equipment pages' }),
      ).toBeNull()
    })
  })
})
