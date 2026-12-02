import { cn } from '@/lib/utils'
import { useRef, type CSSProperties } from 'react'
import { useDemoClock } from '@/hooks/landing/use-demo-clock'
import { useElementSize } from '@/hooks/use-element-size'
import { toPath } from '@/lib/signal-trace'
import {
  DEMO_LAB_EVERY_HOURS,
  DEMO_MODEL,
  DEMO_NOW_MINUTE,
  DEMO_RESIDUAL_SD,
  clockLabel,
  dayTimeline,
} from '@/lib/landing-demo'

const W = 1440
const H = 100
/** Headroom so the line and diamonds never touch the frame. */
const PAD = 0.18
const AXIS_HOURS = [24, 18, 12, 6, 0]

/**
 * Sensor vs lab over the last 24 hours: the actual value as a solid blue line,
 * the soft sensor's hourly prediction as a dashed black line with a dot per
 * hour, and
 * the lab's samples (every 6 h) as diamonds, each tied to the prediction by
 * its error. The chart keeps its own clock, 10 demo minutes a second, and
 * glides every frame (~7 px/s, the hero's pace); its marks are placed with
 * sub-pixel transforms so they glide with the lines instead of ticking a
 * pixel at a time. Illustrative data only.
 *
 * The Actual line is mostly linear — straight between turning points every
 * 2 hours, as a plant value holds or ramps — never a smooth curve, and every
 * lab diamond sits exactly on it. A green band marks ±1 SD around the actual:
 * the spread the prediction is expected to fall within most of the time.
 */
export function DayTimeline() {
  // Its own continuous clock (static when the user prefers reduced motion).
  const t = dayTimeline(DEMO_NOW_MINUTE + useDemoClock())
  const boxRef = useRef<HTMLDivElement>(null)
  const box = useElementSize(boxRef)
  /** A mark's position. Measured: a sub-pixel transform, which glides with
   *  the SVG lines (a `left`/`top` offset snaps to whole pixels and ticks).
   *  Before the first measurement: plain percentages. */
  const place = (xp: number, yp: number): CSSProperties =>
    box
      ? {
          left: 0,
          top: 0,
          transform: `translate3d(${((xp / 100) * box.width).toFixed(2)}px, ${((yp / 100) * box.height).toFixed(2)}px, 0)`,
        }
      : { left: `${xp}%`, top: `${yp}%` }
  // The scale covers the band too, so its edge never leaves the frame.
  const lo = Math.min(t.min, ...t.points.map(p => p.actual - DEMO_RESIDUAL_SD))
  const hi = Math.max(t.max, ...t.points.map(p => p.actual + DEMO_RESIDUAL_SD))
  const span = hi - lo || 1
  const xPct = (minute: number) =>
    ((minute - t.start) / (t.end - t.start)) * 100
  const yPct = (v: number) =>
    (PAD + (1 - (v - lo) / span) * (1 - 2 * PAD)) * 100
  const line = (pick: (p: (typeof t.points)[number]) => number) =>
    toPath(
      t.points.map(p => ({
        x: (xPct(p.minute) / 100) * W,
        y: (yPct(pick(p)) / 100) * H,
      })),
    )
  // ±1 SD around the actual: the top edge left to right, then the bottom
  // edge back, closed into one area.
  const toXY = (minute: number, v: number) =>
    `${((xPct(minute) / 100) * W).toFixed(1)} ${((yPct(v) / 100) * H).toFixed(1)}`
  const bandPath = t.points.length
    ? `M${t.points.map(p => toXY(p.minute, p.actual + DEMO_RESIDUAL_SD)).join(' L')} L${[
        ...t.points,
      ]
        .reverse()
        .map(p => toXY(p.minute, p.actual - DEMO_RESIDUAL_SD))
        .join(' L')} Z`
    : ''
  const last = t.points[t.points.length - 1]
  const worst = Math.max(...t.lab.map(l => Math.abs(l.actual - l.predicted)))

  return (
    <figure className="mb-8 rounded-lg bg-card p-4 ring-1 ring-foreground/10">
      <figcaption className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 text-xs">
        <span className="font-medium text-foreground">Last 24 hours</span>
        <span className="flex flex-wrap items-center gap-x-4 gap-y-1 text-muted-foreground">
          <span className="flex items-center gap-1.5">
            <span aria-hidden className="h-0.5 w-4 rounded-full bg-primary" />
            Actual
          </span>
          <span className="flex items-center gap-1.5">
            <span
              aria-hidden
              className="w-4 border-t-2 border-dashed border-foreground/75"
            />
            Prediction · every hour
          </span>
          <span className="flex items-center gap-1.5">
            <span
              aria-hidden
              className="h-2.5 w-4 rounded-sm bg-emerald-500/25 dark:bg-emerald-400/25"
            />
            ±1 SD
          </span>
          <span className="flex items-center gap-1.5">
            <span
              aria-hidden
              className="size-2 rotate-45 rounded-[1px] bg-primary"
            />
            Lab · every {DEMO_LAB_EVERY_HOURS} h
          </span>
        </span>
      </figcaption>
      <p className="sr-only">
        Over the last 24 hours the soft sensor predicted {DEMO_MODEL.target}{' '}
        every hour ({t.hourly.length} values); the lab measured every{' '}
        {DEMO_LAB_EVERY_HOURS} hours, at{' '}
        {t.lab.map(l => clockLabel(l.minute)).join(', ')}, each within{' '}
        {worst.toFixed(2)} {DEMO_MODEL.unit} of the prediction. The band shows
        one standard deviation ({DEMO_RESIDUAL_SD} {DEMO_MODEL.unit}) either
        side of the actual value.
      </p>

      <div ref={boxRef} aria-hidden className="relative mt-4 h-32 md:h-40">
        <svg
          className="absolute inset-0 size-full overflow-visible"
          viewBox={`0 0 ${W} ${H}`}
          preserveAspectRatio="none"
        >
          {AXIS_HOURS.map(h => (
            <line
              key={h}
              x1={((24 - h) / 24) * W}
              x2={((24 - h) / 24) * W}
              y1={0}
              y2={H}
              stroke="var(--border)"
              strokeDasharray="2 4"
              vectorEffect="non-scaling-stroke"
            />
          ))}
          <path
            data-series="band"
            d={bandPath}
            className="fill-emerald-500/15 dark:fill-emerald-400/15"
            stroke="none"
          />
          <path
            data-series="actual"
            d={line(p => p.actual)}
            fill="none"
            stroke="var(--primary)"
            strokeWidth={1.5}
            strokeLinejoin="round"
            vectorEffect="non-scaling-stroke"
          />
          <path
            data-series="predicted"
            d={line(p => p.predicted)}
            fill="none"
            stroke="var(--foreground)"
            strokeOpacity={0.75}
            strokeWidth={1.75}
            strokeDasharray="6 4"
            strokeLinejoin="round"
            vectorEffect="non-scaling-stroke"
          />
        </svg>

        {/* One dot per hourly prediction. */}
        {t.hourly.map(h => (
          <span
            key={h.minute}
            className="absolute size-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-foreground/75"
            style={place(xPct(h.minute), yPct(h.predicted))}
          />
        ))}

        {t.lab.map(l => {
          const yLine = yPct(l.predicted)
          const yLab = yPct(l.actual)
          return (
            <span key={l.minute}>
              {/* The error: lab sample to the prediction at that minute. */}
              <span
                className="absolute w-px bg-muted-foreground/60"
                style={{
                  ...place(xPct(l.minute), Math.min(yLine, yLab)),
                  height: box
                    ? `${((Math.abs(yLine - yLab) / 100) * box.height).toFixed(2)}px`
                    : `${Math.abs(yLine - yLab)}%`,
                }}
              />
              {/* Position on the wrapper, rotation on the diamond. Tailwind's
                  translate/rotate are their own CSS properties, applied
                  BEFORE `transform` — a position transform on the rotated
                  element itself would run along the 45° axes and throw the
                  diamond off the chart. */}
              <span
                data-mark="lab"
                className="absolute"
                style={place(xPct(l.minute), yLab)}
              >
                <span className="block size-2 -translate-x-1/2 -translate-y-1/2 rotate-45 rounded-[1px] bg-primary" />
              </span>
            </span>
          )
        })}

        {last && (
          <span
            className="absolute -translate-x-1/2 -translate-y-1/2"
            style={place(100, yPct(last.predicted))}
          >
            <span className="absolute inset-0 rounded-full bg-foreground/30 motion-safe:animate-ping" />
            <span className="relative block size-2 rounded-full bg-foreground ring-2 ring-card" />
          </span>
        )}
      </div>

      {/* Lab sample times, under their diamonds. */}
      <div
        aria-hidden
        className="relative mt-2 h-4 font-mono text-[11px] text-foreground"
      >
        {t.lab.map(l => (
          <span
            key={l.minute}
            className="absolute -translate-x-1/2 tabular-nums"
            style={
              box
                ? {
                    left: 0,
                    transform: `translate3d(${((xPct(l.minute) / 100) * box.width).toFixed(2)}px, 0, 0)`,
                  }
                : { left: `${xPct(l.minute)}%` }
            }
          >
            {clockLabel(l.minute)}
          </span>
        ))}
      </div>
      <div
        aria-hidden
        className="relative mt-1 h-4 border-t border-border pt-1 font-mono text-[11px] text-muted-foreground"
      >
        {AXIS_HOURS.map(h => (
          <span
            key={h}
            className={
              h === 24
                ? 'absolute left-0'
                : h === 0
                  ? 'absolute right-0 text-primary'
                  : // Phones keep only the two ends and the 12 h mark, so
                    // "now 16:20" never runs into its neighbour.
                    cn(
                      'absolute -translate-x-1/2',
                      h !== 12 && 'hidden sm:inline',
                    )
            }
            style={
              h === 24 || h === 0
                ? undefined
                : { left: `${((24 - h) / 24) * 100}%` }
            }
          >
            {h === 0 ? `now ${clockLabel(t.end)}` : clockLabel(t.end - h * 60)}
          </span>
        ))}
      </div>
    </figure>
  )
}
