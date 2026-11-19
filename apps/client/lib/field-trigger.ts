/**
 * A button that opens a picker (a popover multi-select, a dialog of tags)
 * drawn as a FORM FIELD — the same box as `SelectTrigger` at its default
 * size (DESIGN.md "Inputs / Fields"): transparent, `border-input`,
 * `rounded-lg`, `h-8`, `text-sm`, the Signal Blue focus halo, and a muted
 * chevron. Kept here rather than in `components/ui/` (generated, immutable),
 * so a custom picker never drifts from the Select beside it.
 */
export const FIELD_TRIGGER_CLASS =
  'flex h-8 cursor-pointer items-center justify-between gap-1.5 rounded-lg border border-input bg-transparent py-2 pr-2 pl-2.5 text-sm whitespace-nowrap transition-colors outline-none select-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-input/30 dark:hover:bg-input/50'

/** The dropdown panel of a custom picker: `SelectContent`'s surface
 *  (`rounded-lg`, `bg-popover`, `shadow-md`, `ring-1 ring-foreground/10`)
 *  with its `p-1` inset, sized to the trigger. */
export const FIELD_MENU_CLASS =
  'w-(--radix-popover-trigger-width) min-w-36 gap-0 p-1'

/** One option row in that panel: `SelectItem`'s row — `rounded-md`, `py-1
 *  px-1.5`, `text-sm` — tinted ONLY under the pointer or keyboard focus
 *  (never on open: the panel is already the popover grey). */
export const FIELD_MENU_ITEM_CLASS =
  'flex w-full cursor-pointer items-center gap-2 rounded-md px-1.5 py-1 text-left text-sm outline-none select-none hover:bg-accent hover:text-accent-foreground focus-visible:bg-accent focus-visible:text-accent-foreground'

/** The chevron a field trigger ends with — `SelectTrigger`'s own icon. */
export const FIELD_TRIGGER_ICON_CLASS =
  'pointer-events-none size-4 shrink-0 text-muted-foreground'
