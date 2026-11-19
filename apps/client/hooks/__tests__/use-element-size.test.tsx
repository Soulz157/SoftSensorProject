import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, render } from '@testing-library/react'
import { useRef } from 'react'
import { useElementSize } from '../use-element-size'

function Probe({ onSize }: { onSize: (s: unknown) => void }) {
  const ref = useRef<HTMLDivElement>(null)
  onSize(useElementSize(ref))
  return <div ref={ref} />
}

describe('useElementSize', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('is null where ResizeObserver does not exist (callers fall back)', () => {
    vi.stubGlobal('ResizeObserver', undefined)
    const seen: unknown[] = []
    render(<Probe onSize={s => seen.push(s)} />)
    expect(seen.at(-1)).toBeNull()
  })

  it('measures on mount and again on every resize', () => {
    let fire: () => void = () => {}
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(cb: () => void) {
          fire = cb
        }
        observe() {}
        disconnect() {}
      },
    )
    const rect = vi
      .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
      .mockReturnValue({ width: 800, height: 160 } as DOMRect)
    const seen: unknown[] = []
    render(<Probe onSize={s => seen.push(s)} />)
    expect(seen.at(-1)).toEqual({ width: 800, height: 160 })
    rect.mockReturnValue({ width: 400, height: 128 } as DOMRect)
    act(() => fire())
    expect(seen.at(-1)).toEqual({ width: 400, height: 128 })
  })
})
