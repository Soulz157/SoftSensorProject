import { useEffect, useState } from 'react'

/** The "How it works" chart's own pace: 10 demo minutes a second, ~7 px a
 *  second across a 24-hour axis — the same glide as the hero and auth lines. */
export const DEMO_CHART_MINUTES_PER_SECOND = 10

/**
 * Demo minutes elapsed since mount, continuous (updated every animation
 * frame), at `minutesPerSecond`. Independent of `useDemoTick`: the KPI tiles
 * keep their once-a-second tick, the chart glides. Holds at 0 when the user
 * prefers reduced motion.
 */
export function useDemoClock(
  minutesPerSecond = DEMO_CHART_MINUTES_PER_SECOND,
): number {
  const [minutes, setMinutes] = useState(0)

  useEffect(() => {
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return
    let raf = 0
    let start: number | null = null
    const tick = (now: number) => {
      start ??= now
      setMinutes(((now - start) / 1000) * minutesPerSecond)
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [minutesPerSecond])

  return minutes
}
