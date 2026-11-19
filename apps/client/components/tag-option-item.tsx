'use client'

import { useState, type KeyboardEvent } from 'react'
import { CommandItem } from '@/components/ui/command'
import { CheckMark } from '@/components/field-multi-options'
import { cn } from '@/lib/utils'

/**
 * One tag in a tag-picking dialog — the Target variable picker (Create
 * Model), Select Tags in Compare Data, and the Data Studio chart's tags. ONE
 * row so the three never drift.
 *
 * Drawn as a `SelectItem` (DESIGN.md "Inputs / Fields"): `rounded-md`, a
 * compact row, `text-sm`, and NO resting fill — the dialog's list is already
 * its own surface. The accent tint appears only under the pointer, or on the
 * row the arrow keys moved to (`useKeyboardCue`): cmdk marks its first row
 * "selected" on open, which used to paint a grey bar nobody had pointed at.
 *
 * `mode` says what kind of pick it is, the way a Select does: `single` ends
 * with a check (cmdk's own, driven by `data-checked`); `multi` starts with a
 * checkbox.
 */
export function TagOptionItem({
  tag,
  label,
  unit,
  dotColor,
  mode,
  checked,
  disabled,
  onSelect,
}: {
  tag: string
  label: string
  unit?: string | null
  /** The chart colour this tag draws with; null hides the dot (keeps its
   *  space, so rows stay aligned). */
  dotColor: string | null
  mode: 'single' | 'multi'
  checked: boolean
  disabled?: boolean
  onSelect: () => void
}) {
  return (
    <CommandItem
      value={`${tag} ${label}`}
      disabled={disabled}
      data-checked={mode === 'single' ? checked : undefined}
      onSelect={onSelect}
      className={cn(
        'cursor-pointer gap-2.5 rounded-md! px-2 py-1.5 text-foreground',
        // No resting fill: cmdk's own `data-selected:bg-muted` is cancelled,
        // the tint returns only on hover or after an arrow key.
        'data-selected:bg-transparent hover:bg-accent hover:text-accent-foreground',
        'in-data-[kbd=true]:data-selected:bg-accent in-data-[kbd=true]:data-selected:text-accent-foreground',
        'data-[disabled=true]:cursor-not-allowed',
      )}
    >
      {mode === 'multi' && <CheckMark checked={checked} />}
      <span
        aria-hidden="true"
        className={cn(
          'size-2.5 shrink-0 rounded-full',
          !dotColor && 'opacity-0',
        )}
        style={dotColor ? { backgroundColor: dotColor } : undefined}
      />
      <span className="grid min-w-0 flex-1 grid-cols-2 items-center gap-4">
        <span className="truncate font-medium">{tag}</span>
        <span className="truncate text-xs text-muted-foreground">
          {label}
          {unit ? ` · ${unit}` : ''}
        </span>
      </span>
      {/* cmdk owns aria-selected (its keyboard row), so the pick is said. */}
      {checked && <span className="sr-only">, selected</span>}
    </CommandItem>
  )
}

/**
 * Whether the arrow keys are driving the list, as props for the `Command`.
 * True after ↑/↓, false again on pointer movement — so the keyboard's row is
 * still shown (`in-data-[kbd=true]`) without the list opening with one row
 * already tinted.
 */
export function useKeyboardCue() {
  const [kbd, setKbd] = useState(false)
  return {
    'data-kbd': kbd,
    onKeyDown: (e: KeyboardEvent) => {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') setKbd(true)
    },
    onPointerMove: () => {
      if (kbd) setKbd(false)
    },
  }
}
