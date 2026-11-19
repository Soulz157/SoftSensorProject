import { describe, expect, it } from 'vitest'
import { placeTooltip } from '../tooltip-placement'

const base = { cw: 1000, ch: 700, w: 380, h: 300 }

describe('placeTooltip', () => {
  it('goes right of and below the pointer when there is room', () => {
    expect(placeTooltip({ ...base, x: 100, y: 100 })).toEqual({
      left: 116,
      top: 116,
    })
  })

  it('flips left when the right side would run past the edge', () => {
    const { left } = placeTooltip({ ...base, x: 800, y: 100 })
    expect(left).toBe(800 - 380 - 8)
    expect(left + 380).toBeLessThan(800) // beside the pointer, not on it
  })

  it('flips above when the bottom would run past the edge', () => {
    const { top } = placeTooltip({ ...base, x: 100, y: 600 })
    expect(top).toBe(600 - 300 - 8)
  })

  it('uses the MEASURED height: a short card is not flipped by a tall guess', () => {
    // A 560px card would flip above this pointer (and be pulled to the top);
    // the real 200px card fits below.
    expect(placeTooltip({ ...base, h: 200, x: 100, y: 400 }).top).toBe(416)
    expect(placeTooltip({ ...base, h: 560, x: 100, y: 400 }).top).toBe(8)
  })

  it('always keeps the whole card inside the container', () => {
    for (const [x, y] of [
      [0, 0],
      [999, 699],
      [500, 350],
      [5, 690],
      [990, 10],
    ] as const) {
      const { left, top } = placeTooltip({ ...base, x, y })
      expect(left).toBeGreaterThanOrEqual(8)
      expect(top).toBeGreaterThanOrEqual(8)
      expect(left + base.w).toBeLessThanOrEqual(base.cw - 8)
      expect(top + base.h).toBeLessThanOrEqual(base.ch - 8)
    }
  })

  it('a card taller than the room keeps its top edge on screen', () => {
    expect(placeTooltip({ ...base, ch: 200, h: 500, x: 100, y: 100 }).top).toBe(
      8,
    )
  })

  it('a card wider than the room keeps its left edge on screen', () => {
    expect(
      placeTooltip({ ...base, cw: 300, w: 380, x: 100, y: 100 }).left,
    ).toBe(8)
  })
})
