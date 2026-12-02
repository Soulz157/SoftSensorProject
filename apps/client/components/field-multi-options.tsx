'use client'

import type { KeyboardEvent } from 'react'
import { CheckIcon } from 'lucide-react'
import { cn } from '@/lib/utils'
import { FIELD_MENU_ITEM_CLASS } from '@/lib/field-trigger'

export interface MultiOption {
  id: string
  label: string
}

/** The system Checkbox's look (`components/ui/checkbox.tsx`), drawn as a
 *  mark inside a row that is itself the control — a real checkbox button
 *  inside the row button would nest two buttons. */
export function CheckMark({ checked }: { checked: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        'flex size-4 shrink-0 items-center justify-center rounded-[4px] border transition-colors',
        checked
          ? 'border-primary bg-primary text-primary-foreground'
          : 'border-input dark:bg-input/30',
      )}
    >
      {checked && <CheckIcon className="size-3.5" />}
    </span>
  )
}

/**
 * The options of a MULTI-select dropdown, inside a `PopoverContent` with
 * `FIELD_MENU_CLASS`. Says it is multi-select twice: a checkbox on every row
 * (not the single check a `Select` shows) and a "Select one or more" line.
 * A row is tinted only under the pointer or keyboard focus — never on open —
 * since the panel's own surface is already the popover grey. ↑/↓ move
 * between rows; Space/Enter toggle (they are buttons).
 */
export function FieldMultiOptions({
  label,
  allLabel,
  options,
  selected,
  onToggle,
  onClear,
}: {
  /** What is being picked, for screen readers ("Plants"). */
  label: string
  /** The first row, checked when nothing is picked; picking it clears. */
  allLabel: string
  options: MultiOption[]
  selected: readonly string[]
  onToggle: (id: string) => void
  onClear: () => void
}) {
  const picked = new Set(selected)
  const move = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
    const rows = Array.from(
      e.currentTarget.querySelectorAll<HTMLButtonElement>('[role="option"]'),
    )
    const at = rows.findIndex(r => r === document.activeElement)
    const next =
      e.key === 'ArrowDown'
        ? Math.min(rows.length - 1, at + 1)
        : Math.max(0, at - 1)
    rows[next]?.focus()
    e.preventDefault()
  }
  const row = (
    id: string,
    text: string,
    checked: boolean,
    onPick: () => void,
  ) => (
    <button
      key={id}
      type="button"
      role="option"
      aria-selected={checked}
      onClick={onPick}
      className={FIELD_MENU_ITEM_CLASS}
    >
      <CheckMark checked={checked} />
      <span className="truncate">{text}</span>
    </button>
  )

  return (
    <div
      role="listbox"
      aria-label={label}
      aria-multiselectable="true"
      onKeyDown={move}
      className="max-h-72 overflow-y-auto"
    >
      <p className="px-1.5 pt-0.5 pb-1 text-xs text-muted-foreground">
        Select one or more
      </p>
      {row('__all__', allLabel, picked.size === 0, onClear)}
      {options.length > 0 && (
        <div role="separator" className="-mx-1 my-1 h-px bg-border" />
      )}
      {options.map(o =>
        row(o.id, o.label, picked.has(o.id), () => onToggle(o.id)),
      )}
    </div>
  )
}
