import { afterEach, describe, expect, it, vi } from 'vitest'
import { render } from '@testing-library/react'
import { DEMO_NOW_MINUTE, dayTimeline } from '@/lib/landing-demo'
import { DayTimeline } from '../day-timeline'

/** "M1.0 2.0 L3.0 4.0 Z" -> points and commands. */
function parse(d: string) {
  const cmds = d.match(/[A-Za-z]/g) ?? []
  const nums = (d.match(/-?\d+(\.\d+)?/g) ?? []).map(Number)
  const pts: [number, number][] = []
  for (let i = 0; i < nums.length; i += 2) pts.push([nums[i]!, nums[i + 1]!])
  return { cmds, pts }
}

const pathOf = (container: HTMLElement, series: string) =>
  container.querySelector(`path[data-series="${series}"]`)?.getAttribute('d') ??
  ''

describe('DayTimeline', () => {
  it('the Actual line runs the whole window again, in straight segments only', () => {
    const { container } = render(<DayTimeline />)
    const { cmds, pts } = parse(pathOf(container, 'actual'))
    expect(pts).toHaveLength(dayTimeline(DEMO_NOW_MINUTE).points.length)
    expect(cmds[0]).toBe('M')
    expect(cmds.slice(1).every(c => c === 'L')).toBe(true)
  })

  it('draws a closed ±1 SD band around the actual, behind the lines', () => {
    const { container } = render(<DayTimeline />)
    const band = container.querySelector('path[data-series="band"]')
    expect(band).toBeTruthy()
    expect(band?.getAttribute('class')).toMatch(/emerald/)
    const { cmds, pts } = parse(band?.getAttribute('d') ?? '')
    const n = dayTimeline(DEMO_NOW_MINUTE).points.length
    // The top edge and the bottom edge, one vertex per point each, closed.
    expect(pts).toHaveLength(2 * n)
    expect(cmds.at(-1)).toBe('Z')
    // Painted first, so the lines and diamonds sit on top of it.
    const paths = Array.from(container.querySelectorAll('path'))
    expect(paths[0]?.getAttribute('data-series')).toBe('band')
  })

  it('the band is centred on the ACTUAL line at every point (top above, bottom below)', () => {
    const { container } = render(<DayTimeline />)
    const band = parse(pathOf(container, 'band')).pts
    const actual = parse(pathOf(container, 'actual')).pts
    const n = actual.length
    actual.forEach(([, y], i) => {
      const top = band[i]![1]
      const bottom = band[2 * n - 1 - i]![1]
      // SVG y grows downward.
      expect(top).toBeLessThan(y)
      expect(bottom).toBeGreaterThan(y)
      // Equal width either side: centred on the actual, not offset.
      expect(y - top).toBeCloseTo(bottom - y, 0)
    })
  })

  it('keeps every drawn shape inside the frame (the scale includes the band)', () => {
    const { container } = render(<DayTimeline />)
    for (const series of ['band', 'actual', 'predicted']) {
      for (const [, y] of parse(pathOf(container, series)).pts) {
        expect(y).toBeGreaterThanOrEqual(0)
        expect(y).toBeLessThanOrEqual(100)
      }
    }
  })

  it('says what the band is in the legend', () => {
    const { getByText } = render(<DayTimeline />)
    expect(getByText('±1 SD')).toBeTruthy()
  })
  it('colours: Actual is the blue line, the prediction the black dashed one', () => {
    const { container } = render(<DayTimeline />)
    const actual = container.querySelector('path[data-series="actual"]')
    const predicted = container.querySelector('path[data-series="predicted"]')
    expect(actual?.getAttribute('stroke')).toBe('var(--primary)')
    expect(actual?.getAttribute('stroke-dasharray')).toBeNull()
    expect(predicted?.getAttribute('stroke')).toBe('var(--foreground)')
    expect(predicted?.getAttribute('stroke-dasharray')).toBeTruthy()
    // Lab samples sit on Actual, so they are blue too.
    const diamonds = Array.from(
      container.querySelectorAll<HTMLElement>('[data-mark="lab"] > span'),
    )
    expect(diamonds.length).toBeGreaterThan(0)
    for (const d of diamonds) expect(d.className).toMatch(/bg-primary/)
  })
  describe('marks glide with sub-pixel transforms once measured', () => {
    afterEach(() => {
      vi.unstubAllGlobals()
      vi.restoreAllMocks()
    })

    it('the element that moves never also rotates (or its move runs along 45°)', () => {
      vi.stubGlobal(
        'ResizeObserver',
        class {
          observe() {}
          disconnect() {}
        },
      )
      vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
        width: 1000,
        height: 160,
      } as DOMRect)
      const { container } = render(<DayTimeline />)
      const moving = Array.from(
        container.querySelectorAll<HTMLElement>('[style*="translate3d"]'),
      )
      expect(moving.length).toBeGreaterThan(0)
      for (const el of moving) expect(el.className).not.toMatch(/\brotate-/)
      // The diamond's rotation lives on its child.
      for (const w of container.querySelectorAll('[data-mark="lab"]')) {
        expect(w.firstElementChild?.className).toMatch(/rotate-45/)
      }
    })

    it('each lab diamond sits where the actual line is, in measured pixels', () => {
      vi.stubGlobal(
        'ResizeObserver',
        class {
          observe() {}
          disconnect() {}
        },
      )
      vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
        width: 1000,
        height: 160,
      } as DOMRect)
      const { container } = render(<DayTimeline />)
      const diamonds = Array.from(
        container.querySelectorAll<HTMLElement>('[data-mark="lab"]'),
      )
      expect(diamonds.length).toBe(dayTimeline(DEMO_NOW_MINUTE).lab.length)
      const t = dayTimeline(DEMO_NOW_MINUTE)
      const d = pathOf(container, 'actual')
      const vertices = parse(d).pts
      for (const [i, el] of diamonds.entries()) {
        // No left/top offset (those snap to whole pixels): a transform only.
        expect(el.style.left).toBe('0px')
        const m = /translate3d\(([-\d.]+)px, ([-\d.]+)px/.exec(
          el.style.transform,
        )
        expect(m).toBeTruthy()
        const x = Number(m![1])
        const y = Number(m![2])
        // Same place as the actual line at that minute (SVG is 1440 × 100).
        const lab = t.lab[i]!
        const xs = ((lab.minute - t.start) / (t.end - t.start)) * 1000
        expect(x).toBeCloseTo(xs, 1)
        const v = vertices.find(
          ([vx]) => Math.abs((vx / 1440) * 1000 - x) < 0.2,
        )
        expect(v).toBeTruthy()
        expect(y).toBeCloseTo((v![1] / 100) * 160, 0)
      }
    })
  })
})
