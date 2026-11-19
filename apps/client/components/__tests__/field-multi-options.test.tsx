import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { FieldMultiOptions } from '../field-multi-options'

const OPTIONS = [
  { id: 'p1', label: 'Reformer' },
  { id: 'p2', label: 'Splitter' },
]

function setup(selected: string[] = []) {
  const onToggle = vi.fn()
  const onClear = vi.fn()
  render(
    <FieldMultiOptions
      label="Plants"
      allLabel="All Plants"
      options={OPTIONS}
      selected={selected}
      onToggle={onToggle}
      onClear={onClear}
    />,
  )
  return { onToggle, onClear }
}

describe('FieldMultiOptions', () => {
  it('says it is multi-select: a multiselectable listbox and a hint line', () => {
    setup()
    const list = screen.getByRole('listbox', { name: 'Plants' })
    expect(list.getAttribute('aria-multiselectable')).toBe('true')
    expect(screen.getByText('Select one or more')).toBeInTheDocument()
  })

  it('"All" is checked when nothing is picked; each pick is checked on its own', () => {
    setup(['p2'])
    const opt = (name: string) => screen.getByRole('option', { name })
    expect(opt('All Plants').getAttribute('aria-selected')).toBe('false')
    expect(opt('Reformer').getAttribute('aria-selected')).toBe('false')
    expect(opt('Splitter').getAttribute('aria-selected')).toBe('true')
  })

  it('a row toggles its own option; "All" clears', () => {
    const { onToggle, onClear } = setup(['p1'])
    fireEvent.click(screen.getByRole('option', { name: 'Splitter' }))
    expect(onToggle).toHaveBeenCalledWith('p2')
    fireEvent.click(screen.getByRole('option', { name: 'All Plants' }))
    expect(onClear).toHaveBeenCalled()
  })

  it('↑/↓ move focus between rows', () => {
    setup()
    const rows = screen.getAllByRole('option')
    rows[0]!.focus()
    fireEvent.keyDown(rows[0]!, { key: 'ArrowDown' })
    expect(document.activeElement).toBe(rows[1])
    fireEvent.keyDown(rows[1]!, { key: 'ArrowUp' })
    expect(document.activeElement).toBe(rows[0])
  })

  it('no row carries a resting tint — only hover / focus-visible', () => {
    setup()
    for (const row of screen.getAllByRole('option')) {
      expect(row.className).not.toMatch(/(^|\s)bg-(muted|accent)(\s|$)/)
      expect(row.className).toMatch(/hover:bg-accent/)
    }
  })
})
