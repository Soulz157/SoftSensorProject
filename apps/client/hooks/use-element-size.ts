import { useEffect, useState, type RefObject } from 'react'

/**
 * An element's rendered size in CSS pixels, kept current with a
 * ResizeObserver; null until measured (and where ResizeObserver does not
 * exist), so a caller can fall back to percentage layout.
 */
export function useElementSize(
  ref: RefObject<HTMLElement | null>,
): { width: number; height: number } | null {
  const [size, setSize] = useState<{ width: number; height: number } | null>(
    null,
  )

  useEffect(() => {
    const el = ref.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const measure = () => {
      const r = el.getBoundingClientRect()
      setSize(prev =>
        prev && prev.width === r.width && prev.height === r.height
          ? prev
          : { width: r.width, height: r.height },
      )
    }
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    measure()
    return () => ro.disconnect()
  }, [ref])

  return size
}
