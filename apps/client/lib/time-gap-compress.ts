/**
 * A time axis with its long silences squeezed out.
 *
 * Monitoring series arrive in bursts: a schedule runs for two days, stops for
 * three weeks, starts again. On a true time axis the two bursts are pushed to
 * opposite edges and each shrinks to a sliver. Here every silence longer than
 * a threshold is drawn `GAP_SLOTS` cadence-steps wide instead, and reported,
 * so a chart can mark it ("No data") rather than hide that it happened.
 *
 * `toX` maps a real time to the compressed axis and `fromX` maps back, so
 * axis labels and tooltips keep printing real times. Both are monotone: the
 * order of points never changes, only the empty stretches shrink.
 *
 * Pure module: no React, no IO.
 */

/** A silence shorter than this is never squeezed: an ordinary lull. */
export const MIN_GAP_MS = 6 * 60 * 60 * 1000
/** A silence must also be this many times the series' usual spacing. */
export const GAP_FACTOR = 6
/** How wide a squeezed silence is drawn, in usual-spacing steps. */
export const GAP_SLOTS = 3

export interface CompressedGap {
  /** Real time of the last point before the silence. */
  start: number
  /** Real time of the first point after it. */
  end: number
  /** Where the silence sits on the compressed axis. */
  x0: number
  x1: number
}

export interface Timeline {
  toX: (t: number) => number
  fromX: (x: number) => number
  gaps: CompressedGap[]
}

const IDENTITY: Timeline = { toX: t => t, fromX: x => x, gaps: [] }

function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b)
  const mid = Math.floor(s.length / 2)
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2
}

/** Build the compressed axis for these timestamps (any order, repeats ok). */
export function compressTimeline(timestamps: readonly number[]): Timeline {
  const ts = [...new Set(timestamps.filter(Number.isFinite))].sort(
    (a, b) => a - b,
  )
  if (ts.length < 3) return IDENTITY

  const steps = ts.slice(1).map((t, i) => t - ts[i]!)
  const usual = median(steps)
  if (!(usual > 0)) return IDENTITY
  const threshold = Math.max(MIN_GAP_MS, GAP_FACTOR * usual)
  const width = GAP_SLOTS * usual

  // Each squeezed silence, with how much real time it hides and how much the
  // axis has shed BEFORE it.
  const raw: { start: number; end: number; removed: number; before: number }[] =
    []
  let shed = 0
  for (let i = 0; i < steps.length; i++) {
    if (steps[i]! <= threshold) continue
    const start = ts[i]!
    const end = ts[i + 1]!
    const removed = end - start - width
    raw.push({ start, end, removed, before: shed })
    shed += removed
  }
  if (raw.length === 0) return IDENTITY

  const gaps: CompressedGap[] = raw.map(g => ({
    start: g.start,
    end: g.end,
    x0: g.start - g.before,
    x1: g.start - g.before + width,
  }))

  const toX = (t: number): number => {
    let removed = 0
    for (const g of raw) {
      if (t >= g.end) {
        removed = g.before + g.removed
        continue
      }
      if (t > g.start) {
        // Inside the silence: spread it evenly over its squeezed width.
        return g.start - g.before + ((t - g.start) / (g.end - g.start)) * width
      }
      break
    }
    return t - removed
  }

  const fromX = (x: number): number => {
    for (let i = 0; i < gaps.length; i++) {
      const g = gaps[i]!
      const r = raw[i]!
      if (x <= g.x0) return x + r.before
      if (x < g.x1) return r.start + ((x - g.x0) / width) * (r.end - r.start)
    }
    const last = raw[raw.length - 1]!
    return x + last.before + last.removed
  }

  return { toX, fromX, gaps }
}

/** At most `max` of these values, evenly spread, first and last included.
 *  Ticks taken from real data points never land inside a squeezed silence. */
export function evenTicks(values: readonly number[], max: number): number[] {
  if (values.length <= max) return [...values]
  const step = (values.length - 1) / (max - 1)
  const picked = new Set<number>()
  for (let i = 0; i < max; i++) picked.add(values[Math.round(i * step)]!)
  return [...picked]
}
