/**
 * Where a hover card goes, relative to the pointer, inside a container.
 *
 * Prefers the right of and below the pointer; flips to the left / above when
 * that would run past the edge; then pulls the result back inside so the
 * whole card is on screen. The card always sits `gap` px to one SIDE of the
 * pointer, so clamping it vertically never lays it over the thing hovered.
 * Pure: the caller measures the card (a card's height depends on what it
 * lists) and passes it in.
 */
export interface TooltipPlacementInput {
  /** Pointer position inside the container. */
  x: number
  y: number
  /** Container size. */
  cw: number
  ch: number
  /** Card size, measured. */
  w: number
  h: number
  /** Distance from the pointer. */
  gap?: number
  /** Minimum distance from the container's edges. */
  edge?: number
}

function clamp(value: number, min: number, max: number): number {
  // A card bigger than the room keeps its top-left corner on screen.
  if (max < min) return min
  return Math.min(Math.max(value, min), max)
}

export function placeTooltip({
  x,
  y,
  cw,
  ch,
  w,
  h,
  gap = 16,
  edge = 8,
}: TooltipPlacementInput): { left: number; top: number } {
  const rawLeft = x + gap + w > cw ? x - w - gap / 2 : x + gap
  const rawTop = y + gap + h > ch ? y - h - gap / 2 : y + gap
  return {
    left: clamp(rawLeft, edge, cw - w - edge),
    top: clamp(rawTop, edge, ch - h - edge),
  }
}
