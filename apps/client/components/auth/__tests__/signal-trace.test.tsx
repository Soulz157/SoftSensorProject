import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render } from '@testing-library/react'
import { SignalTrace } from '../signal-trace'

// Draw once, synchronously: reduced motion draws a single frame and stops.
beforeEach(() => {
  vi.stubGlobal('matchMedia', () => ({
    matches: true,
    addEventListener: () => {},
    removeEventListener: () => {},
  }))
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  )
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
    width: 600,
    height: 300,
    top: 0,
    left: 0,
    right: 600,
    bottom: 300,
    x: 0,
    y: 0,
    toJSON: () => ({}),
  } as DOMRect)
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const ys = (d: string) =>
  (d.match(/-?\d+(\.\d+)?/g) ?? []).map(Number).filter((_, i) => i % 2 === 1)

describe('SignalTrace (auth pages) — Actual line and its ±1 SD band', () => {
  it('draws a closed green band around the actual line, behind it', () => {
    const { container } = render(<SignalTrace variant="chart" actual />)
    const band = container.querySelector('path[data-series="band"]')
    const actual = container.querySelector('path[data-series="actual"]')
    expect(band?.getAttribute('class')).toMatch(/emerald/)
    expect(band?.getAttribute('d')).toMatch(/Z$/)
    // Painted before the actual line, so the line sits on top.
    const paths = Array.from(container.querySelectorAll('path'))
    expect(paths.indexOf(band as SVGPathElement)).toBeLessThan(
      paths.indexOf(actual as SVGPathElement),
    )
  })

  it('the band is centred on the actual line: equal width above and below', () => {
    const { container } = render(<SignalTrace variant="chart" actual />)
    const line = ys(
      container
        .querySelector('path[data-series="actual"]')
        ?.getAttribute('d') ?? '',
    )
    const band = ys(
      container.querySelector('path[data-series="band"]')?.getAttribute('d') ??
        '',
    )
    const n = line.length
    expect(band).toHaveLength(2 * n)
    line.forEach((y, i) => {
      const top = band[i]!
      const bottom = band[2 * n - 1 - i]!
      expect(top).toBeLessThan(y)
      expect(bottom).toBeGreaterThan(y)
      expect(y - top).toBeCloseTo(bottom - y, 0)
    })
  })

  it('the chart legend names the band; no band without the actual line', () => {
    const withActual = render(<SignalTrace variant="chart" actual />)
    expect(withActual.getByText('±1 SD')).toBeTruthy()
    withActual.unmount()
    const { container } = render(<SignalTrace variant="chart" />)
    expect(container.querySelector('path[data-series="band"]')).toBeNull()
  })

  it('the background line variant gets the band too', () => {
    const { container } = render(<SignalTrace variant="line" actual />)
    expect(
      container.querySelector('path[data-series="band"]')?.getAttribute('d'),
    ).toMatch(/Z$/)
  })
  it('colours: Actual blue, prediction black — and the same language without an Actual line', () => {
    const both = render(<SignalTrace variant="chart" actual />)
    expect(
      both.container
        .querySelector('path[data-series="actual"]')
        ?.getAttribute('stroke'),
    ).toBe('var(--primary)')
    expect(
      both.container
        .querySelector('path[data-series="predicted"]')
        ?.getAttribute('stroke'),
    ).toBe('var(--foreground)')
    both.unmount()
    // The landing hero / tag feed draw only a prediction: still black, with
    // the lab diamonds blue (the measured truth).
    const alone = render(<SignalTrace variant="line" hourly />)
    const pred = alone.container.querySelector('path[data-series="predicted"]')
    expect(pred?.getAttribute('stroke')).toBe('var(--foreground)')
    expect(
      alone.container.querySelector('g[fill="var(--primary)"]'),
    ).toBeTruthy()
    alone.unmount()
  })

  it('where the prediction is the only line it is drawn a little heavier', () => {
    const width = (el: Element | null) =>
      Number(el?.getAttribute('stroke-width'))
    const withActual = render(<SignalTrace variant="line" actual />)
    const a = width(
      withActual.container.querySelector('path[data-series="predicted"]'),
    )
    withActual.unmount()
    const heroLine = render(<SignalTrace variant="line" hourly />)
    const b = width(
      heroLine.container.querySelector('path[data-series="predicted"]'),
    )
    heroLine.unmount()
    expect(b).toBeGreaterThan(a)
  })
})
