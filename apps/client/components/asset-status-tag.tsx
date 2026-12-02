import { AlertCircle } from 'lucide-react'
import { cn } from '@/lib/utils'
import { isAbnormal } from '@/lib/overview-status'
import { EQUIPMENT_BADGE, EQUIPMENT_DOT } from '@/constants/status'
import type { NodeStatus } from '@/store/status-colors'

/**
 * A status as a dot AND its word, the one look the Overview's Asset Hierarchy
 * and the plant page's inspector share (so a model reads the same on both).
 *
 * - `binary`: Normal / Abnormal (equipment and plants — the one binary rule).
 * - default: the four-word reading (a MODEL's `normalizeModelStatus`).
 *
 * A pulse only for an active alarm, and only where motion is allowed.
 */
export function StatusTag({
  status,
  binary,
}: {
  status: NodeStatus
  binary?: boolean
}) {
  if (binary) {
    const abnormal = isAbnormal(status)
    return (
      <span className="ml-auto flex shrink-0 items-center gap-1.5">
        <span
          aria-hidden="true"
          className={cn(
            'h-2 w-2 shrink-0 rounded-full',
            abnormal ? 'bg-red-500' : 'bg-green-500',
            abnormal && 'ring-4 ring-destructive/20 motion-safe:animate-pulse',
          )}
        />
        <span
          className={cn(
            'text-xs font-semibold',
            abnormal
              ? 'text-red-700 dark:text-red-400'
              : 'text-green-700 dark:text-green-400',
          )}
        >
          {abnormal ? 'Abnormal' : 'Normal'}
        </span>
      </span>
    )
  }
  return (
    <span className="ml-auto flex shrink-0 items-center gap-1.5">
      <span
        aria-hidden="true"
        className={cn(
          'h-2 w-2 shrink-0 rounded-full',
          EQUIPMENT_DOT[status] ?? 'bg-zinc-400',
          status === 'alarm' &&
            'ring-4 ring-destructive/20 motion-safe:animate-pulse',
        )}
      />
      <span
        className={cn(
          'text-xs font-semibold capitalize',
          EQUIPMENT_BADGE[status] ?? 'text-muted-foreground',
        )}
      >
        {status}
      </span>
    </span>
  )
}

/**
 * A model that could not deploy is not running: an alert (red, `AlertCircle` —
 * DESIGN_SYSTEM §5), at the one badge size (`h-5 px-2 text-xs`).
 */
export function DeployFailedBadge() {
  return (
    <span className="ml-auto flex h-5 shrink-0 items-center gap-1 rounded-full bg-red-500/15 px-2 text-xs font-semibold text-red-700 dark:text-red-400">
      <AlertCircle aria-hidden="true" className="size-3" />
      Deploy Failed
    </span>
  )
}
