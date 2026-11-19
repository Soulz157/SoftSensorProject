'use client'

import { useEffect, useState, type RefObject } from 'react'
import { ChevronDown } from 'lucide-react'

/** Within this many px of the bottom counts as "at the bottom". */
const BOTTOM_SLACK_PX = 4

function viewportOf(box: HTMLElement | null): HTMLElement | null {
  return (
    box?.querySelector<HTMLElement>('[data-slot="scroll-area-viewport"]') ??
    null
  )
}

/**
 * Whether a `ScrollArea` inside `boxRef` has content hidden below. Re-read on
 * scroll and whenever the viewport or its content changes size (a tree row
 * expanding, the window shrinking). Never set synchronously in the effect:
 * the ResizeObserver's own first callback does the initial read.
 */
export function useHasMoreBelow(boxRef: RefObject<HTMLElement | null>) {
  const [more, setMore] = useState(false)
  useEffect(() => {
    const viewport = viewportOf(boxRef.current)
    if (!viewport || typeof ResizeObserver === 'undefined') return
    const read = () =>
      setMore(
        viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight >
          BOTTOM_SLACK_PX,
      )
    const observer = new ResizeObserver(read)
    observer.observe(viewport)
    if (viewport.firstElementChild) observer.observe(viewport.firstElementChild)
    viewport.addEventListener('scroll', read, { passive: true })
    return () => {
      observer.disconnect()
      viewport.removeEventListener('scroll', read)
    }
  }, [boxRef])
  return more
}

/**
 * "There is more below" for a scrolling panel on a short screen: a fade at
 * the bottom edge and a small "More below" button that scrolls the panel
 * down. Shown only while something is actually hidden below — gone once the
 * reader reaches the end, and never shown when everything fits.
 *
 * Place it as a sibling of the `ScrollArea`, inside a `relative` box passed
 * as `boxRef`.
 */
export function ScrollMoreHint({
  boxRef,
}: {
  boxRef: RefObject<HTMLElement | null>
}) {
  const more = useHasMoreBelow(boxRef)
  if (!more) return null
  const scrollDown = () => {
    const viewport = viewportOf(boxRef.current)
    if (!viewport) return
    const reduce =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    viewport.scrollBy({
      top: viewport.clientHeight * 0.8,
      behavior: reduce ? 'auto' : 'smooth',
    })
  }
  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-0 flex h-12 items-end justify-center bg-gradient-to-t from-card to-transparent pb-2">
      <button
        type="button"
        onClick={scrollDown}
        className="pointer-events-auto flex h-6 cursor-pointer items-center gap-1 rounded-full bg-card px-2.5 text-xs font-medium text-muted-foreground ring-1 ring-foreground/10 outline-none transition-colors hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        More below
        <ChevronDown aria-hidden="true" className="size-3.5" />
      </button>
    </div>
  )
}
