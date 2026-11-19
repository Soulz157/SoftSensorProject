import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { Command, CommandList } from '@/components/ui/command'
import { TagOptionItem, useKeyboardCue } from '../tag-option-item'

function List({
  mode,
  checked = [],
  onSelect = () => {},
}: {
  mode: 'single' | 'multi'
  checked?: string[]
  onSelect?: (tag: string) => void
}) {
  const cue = useKeyboardCue()
  return (
    <Command data-testid="cmd" {...cue}>
      <CommandList>
        {['TI-101', 'FI-205'].map(tag => (
          <TagOptionItem
            key={tag}
            tag={tag}
            label={`${tag} label`}
            unit="°C"
            dotColor="red"
            mode={mode}
            checked={checked.includes(tag)}
            onSelect={() => onSelect(tag)}
          />
        ))}
      </CommandList>
    </Command>
  )
}

const rowOf = (tag: string) =>
  screen.getByText(tag).closest('[data-slot="command-item"]') as HTMLElement

describe('TagOptionItem', () => {
  it('has no resting fill: cmdk’s first-row highlight is cancelled', () => {
    render(<List mode="multi" />)
    const cls = rowOf('TI-101').className
    expect(cls).toMatch(/data-selected:bg-transparent/)
    expect(cls).not.toMatch(/data-selected:bg-muted/)
    expect(cls).toMatch(/hover:bg-accent/)
    // The keyboard row is tinted only once the arrows drive the list.
    expect(screen.getByTestId('cmd').getAttribute('data-kbd')).toBe('false')
    fireEvent.keyDown(screen.getByTestId('cmd'), { key: 'ArrowDown' })
    expect(screen.getByTestId('cmd').getAttribute('data-kbd')).toBe('true')
    fireEvent.pointerMove(screen.getByTestId('cmd'))
    expect(screen.getByTestId('cmd').getAttribute('data-kbd')).toBe('false')
  })

  it('multi: a checkbox per row, filled when picked; no single-select check', () => {
    render(<List mode="multi" checked={['FI-205']} />)
    expect(rowOf('FI-205').getAttribute('data-checked')).toBeNull()
    expect(rowOf('FI-205').textContent).toMatch(/, selected/)
    expect(rowOf('TI-101').textContent).not.toMatch(/, selected/)
    expect(rowOf('FI-205').querySelector('.bg-primary')).not.toBeNull()
  })

  it('single: cmdk’s own trailing check, driven by data-checked', () => {
    render(<List mode="single" checked={['TI-101']} />)
    expect(rowOf('TI-101').getAttribute('data-checked')).toBe('true')
    expect(rowOf('FI-205').getAttribute('data-checked')).toBe('false')
  })

  it('selecting a row reports its tag, and shows the label and unit', () => {
    const onSelect = vi.fn()
    render(<List mode="multi" onSelect={onSelect} />)
    expect(screen.getByText('FI-205 label · °C')).toBeInTheDocument()
    fireEvent.click(rowOf('FI-205'))
    expect(onSelect).toHaveBeenCalledWith('FI-205')
  })
})
