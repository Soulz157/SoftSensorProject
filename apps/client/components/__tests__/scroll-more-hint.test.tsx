import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { useRef } from 'react'
import { ScrollMoreHint } from '../scroll-more-hint'

let fire: () => void = () => {}
class FakeObserver {
  constructor(cb: () => void) {
    fire = cb
  }
  observe() {}
  disconnect() {}
}

function Harness() {
  const ref = useRef<HTMLDivElement>(null)
  return (
    <div ref={ref} className="relative">
      {/* The viewport the hook looks for, as ScrollArea renders it. */}
      <div data-slot="scroll-area-viewport">
        <div>content</div>
      </div>
      <ScrollMoreHint boxRef={ref} />
    </div>
  )
}

function viewport() {
  return document.querySelector<HTMLElement>(
    '[data-slot="scroll-area-viewport"]',
  )!
}
function size(el: HTMLElement, scrollHeight: number, clientHeight: number) {
  Object.defineProperty(el, 'scrollHeight', {
    configurable: true,
    value: scrollHeight,
  })
  Object.defineProperty(el, 'clientHeight', {
    configurable: true,
    value: clientHeight,
  })
}

describe('ScrollMoreHint', () => {
  beforeEach(() => vi.stubGlobal('ResizeObserver', FakeObserver))
  afterEach(() => vi.unstubAllGlobals())

  it('shows "More below" only while content is hidden below', () => {
    render(<Harness />)
    const vp = viewport()
    size(vp, 1000, 300)
    act(() => fire())
    expect(
      screen.getByRole('button', { name: /more below/i }),
    ).toBeInTheDocument()

    // Scrolled to the end: gone.
    vp.scrollTop = 700
    act(() => {
      fireEvent.scroll(vp)
    })
    expect(screen.queryByRole('button', { name: /more below/i })).toBeNull()
  })

  it('never shows when everything fits', () => {
    render(<Harness />)
    size(viewport(), 300, 300)
    act(() => fire())
    expect(screen.queryByRole('button', { name: /more below/i })).toBeNull()
  })

  it('clicking it scrolls the panel down by most of a screen', () => {
    render(<Harness />)
    const vp = viewport()
    size(vp, 1000, 300)
    const scrollBy = vi.fn()
    vp.scrollBy = scrollBy as unknown as typeof vp.scrollBy
    act(() => fire())
    fireEvent.click(screen.getByRole('button', { name: /more below/i }))
    expect(scrollBy).toHaveBeenCalledWith(expect.objectContaining({ top: 240 }))
  })
})
