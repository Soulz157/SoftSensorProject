'use client'

import { useEffect, useState } from 'react'
import { AlertCircle, CheckCircle2, Loader2 } from 'lucide-react'
import type { InputKnowledge } from '@/lib/model-import-setup'

/**
 * The isolated container reading which inputs an uploaded model expects.
 * It runs right after the upload and can take a while (the file is loaded
 * in a sandbox), so the wait is shown as work in progress: a spinner, a
 * sweeping bar and the seconds elapsed. Then what it found, or why not.
 * Motion only under `motion-safe:`; screen readers hear each state once.
 */
export function ModelReadStatus({
  inspecting,
  knowledge,
  error,
}: {
  inspecting: boolean
  knowledge: InputKnowledge
  /** Why the inputs could not be read (failed or timed out), or null. */
  error: string | null
}) {
  if (inspecting) return <Reading />
  if (error) {
    return (
      <p
        role="status"
        className="flex items-start gap-2 rounded-lg bg-muted/40 px-3 py-2 text-xs text-muted-foreground"
      >
        <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
        <span>
          Could not read the model&apos;s inputs ({error}). The check in Step 3
          compares them again.
        </span>
      </p>
    )
  }
  if (knowledge.kind === 'names' || knowledge.kind === 'count') {
    const n =
      knowledge.kind === 'names' ? knowledge.names.length : knowledge.count
    return (
      <p
        role="status"
        className="flex items-center gap-2 rounded-lg bg-muted/40 px-3 py-2 text-xs text-foreground"
      >
        <CheckCircle2
          className="h-3.5 w-3.5 shrink-0 text-primary"
          aria-hidden
        />
        <span>
          <span className="font-mono font-medium tabular-nums">{n}</span> input
          {n === 1 ? '' : 's'} read from the model
          {knowledge.kind === 'count' && (
            <span className="text-muted-foreground">
              {' '}
              (it records no names — give them in its training order)
            </span>
          )}
        </span>
      </p>
    )
  }
  return null
}

function Reading() {
  // Seconds since the read began, so a long read visibly is not stuck.
  const [seconds, setSeconds] = useState(0)
  useEffect(() => {
    const started = Date.now()
    const timer = setInterval(
      () => setSeconds(Math.floor((Date.now() - started) / 1000)),
      1000,
    )
    return () => clearInterval(timer)
  }, [])

  return (
    <div
      role="status"
      aria-live="polite"
      className="space-y-2 rounded-lg bg-muted/40 px-3 py-2.5"
    >
      <div className="flex items-center gap-2 text-xs">
        <Loader2
          className="h-3.5 w-3.5 shrink-0 text-primary motion-safe:animate-spin"
          aria-hidden
        />
        <span className="text-foreground">
          Reading the model&apos;s inputs in an isolated container…
        </span>
        <span
          className="ml-auto font-mono text-muted-foreground tabular-nums"
          aria-hidden
        >
          {seconds}s
        </span>
      </div>
      <div
        className="h-1 overflow-hidden rounded-full bg-primary/15"
        aria-hidden
      >
        <div className="h-full w-2/5 rounded-full bg-primary motion-safe:animate-[indeterminate-sweep_1.4s_ease-in-out_infinite]" />
      </div>
      <p className="text-[11px] text-muted-foreground">
        The file is opened in a sandbox, never in the platform itself. This
        usually takes a few seconds; a large model can take longer.
      </p>
    </div>
  )
}
