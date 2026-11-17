import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import { DEMO_CHART_MINUTES_PER_SECOND, useDemoClock } from '../use-demo-clock'

let frames: FrameRequestCallback[] = []
const runFrame = (at: number) => {
  const due = frames
  frames = []
  act(() => due.forEach(cb => cb(at)))
}

describe('useDemoClock', () => {
  beforeEach(() => {
    frames = []
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      frames.push(cb)
      return frames.length
    })
    vi.stubGlobal('cancelAnimationFrame', () => {})
  })
  afterEach(() => vi.unstubAllGlobals())

  it('runs 10 demo minutes a second, continuously frame to frame', () => {
    expect(DEMO_CHART_MINUTES_PER_SECOND).toBe(10)
    const { result } = renderHook(() => useDemoClock())
    expect(result.current).toBe(0)
    runFrame(1000) // first frame sets the start
    expect(result.current).toBe(0)
    runFrame(1016)
    expect(result.current).toBeCloseTo(0.16, 6)
    runFrame(1500)
    expect(result.current).toBeCloseTo(5, 6)
    runFrame(4000)
    expect(result.current).toBeCloseTo(30, 6)
  })

  it('takes another pace when asked', () => {
    const { result } = renderHook(() => useDemoClock(2))
    runFrame(0)
    runFrame(3000)
    expect(result.current).toBeCloseTo(6, 6)
  })

  it('holds at 0 when the user prefers reduced motion', () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true }))
    const { result } = renderHook(() => useDemoClock())
    expect(frames).toHaveLength(0)
    expect(result.current).toBe(0)
  })
})
