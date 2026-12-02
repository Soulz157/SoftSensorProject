import { describe, it, expect } from 'vitest'
import {
  GAP_SLOTS,
  MIN_GAP_MS,
  compressTimeline,
  evenTicks,
} from '@/lib/time-gap-compress'

const H = 3_600_000
const D = 24 * H
const T0 = Date.UTC(2026, 10, 3, 0)

/** `n` hourly stamps starting at `start`. */
const hourly = (start: number, n: number) =>
  Array.from({ length: n }, (_, i) => start + i * H)

describe('compressTimeline', () => {
  it('leaves an unbroken hourly series exactly as it is', () => {
    const ts = hourly(T0, 48)
    const tl = compressTimeline(ts)
    expect(tl.gaps).toEqual([])
    for (const t of ts) expect(tl.toX(t)).toBe(t)
  })

  it('squeezes a long silence to a few slots and reports it', () => {
    const before = hourly(T0, 24)
    const after = hourly(T0 + 20 * D, 24) // 19 days of nothing in between
    const tl = compressTimeline([...before, ...after])

    expect(tl.gaps).toHaveLength(1)
    const gap = tl.gaps[0]!
    expect(gap.start).toBe(before[before.length - 1])
    expect(gap.end).toBe(after[0])
    // On screen the gap takes GAP_SLOTS hourly slots, not 19 days.
    expect(gap.x1 - gap.x0).toBe(GAP_SLOTS * H)
    expect(tl.toX(after[0]!) - tl.toX(before[before.length - 1]!)).toBe(
      GAP_SLOTS * H,
    )
    // Spacing inside each side is untouched.
    expect(tl.toX(after[1]!) - tl.toX(after[0]!)).toBe(H)
  })

  it('maps back to the real time, so labels and tooltips stay true', () => {
    const ts = [...hourly(T0, 12), ...hourly(T0 + 10 * D, 12)]
    const tl = compressTimeline(ts)
    for (const t of ts) expect(tl.fromX(tl.toX(t))).toBe(t)
  })

  it('keeps the order of every point (the axis never folds back)', () => {
    const ts = [
      ...hourly(T0, 5),
      ...hourly(T0 + 3 * D, 5),
      ...hourly(T0 + 9 * D, 5),
    ]
    const tl = compressTimeline(ts)
    const xs = ts.map(tl.toX)
    expect([...xs].sort((a, b) => a - b)).toEqual(xs)
    expect(tl.gaps).toHaveLength(2)
  })

  it('does not treat an ordinary lull as a gap (below the minimum)', () => {
    // 4 h without a point in an hourly series: short of MIN_GAP_MS (6 h).
    expect(MIN_GAP_MS).toBe(6 * H)
    const ts = [...hourly(T0, 10), ...hourly(T0 + 14 * H, 10)]
    expect(compressTimeline(ts).gaps).toEqual([])
  })

  it('scales the threshold with the cadence: a daily series is not all gaps', () => {
    const ts = Array.from({ length: 10 }, (_, i) => T0 + i * D)
    expect(compressTimeline(ts).gaps).toEqual([])
  })

  it('accepts unsorted and duplicate stamps', () => {
    const ts = [T0 + 10 * D, T0, T0 + H, T0 + H, T0 + 10 * D + H]
    const tl = compressTimeline(ts)
    expect(tl.gaps).toHaveLength(1)
    expect(tl.toX(T0 + 10 * D)).toBeGreaterThan(tl.toX(T0 + H))
  })

  it('is the identity with too few points to judge', () => {
    expect(compressTimeline([]).gaps).toEqual([])
    const one = compressTimeline([T0])
    expect(one.toX(T0)).toBe(T0)
    expect(one.fromX(T0)).toBe(T0)
  })
})

describe('evenTicks', () => {
  it('picks at most `max` values, first and last included, in order', () => {
    const values = Array.from({ length: 100 }, (_, i) => i * 10)
    const ticks = evenTicks(values, 8)
    expect(ticks.length).toBeLessThanOrEqual(8)
    expect(ticks[0]).toBe(0)
    expect(ticks[ticks.length - 1]).toBe(990)
    expect([...ticks].sort((a, b) => a - b)).toEqual(ticks)
  })

  it('returns every value when there are few', () => {
    expect(evenTicks([1, 2, 3], 8)).toEqual([1, 2, 3])
    expect(evenTicks([], 8)).toEqual([])
  })
})
