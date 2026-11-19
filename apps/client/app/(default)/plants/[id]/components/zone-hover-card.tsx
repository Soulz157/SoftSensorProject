import { Badge } from '@/components/ui/badge'
import { Separator } from '@/components/ui/separator'
import { cn } from '@/lib/utils'
import { BINARY_STATUS_META, type BinaryStatus } from '@/lib/overview-status'

interface ZoneHoverCardProps {
  name: string
  counts: Record<BinaryStatus, number>
  deviceCount: number
}

// Per-zone status breakdown shown inside the plant map's Radix tooltip — mirrors
// the workspace overview hover card (overview-map.tsx) for visual parity.
export function ZoneHoverCard({
  name,
  counts,
  deviceCount,
}: ZoneHoverCardProps) {
  return (
    <div className="w-44">
      <p className="mb-2.5 truncate text-xs font-semibold leading-tight text-foreground">
        {name}
      </p>

      <div className="space-y-1.5">
        {(
          Object.entries(BINARY_STATUS_META) as [
            BinaryStatus,
            { label: string; dot: string; text: string },
          ][]
        ).map(([key, meta]) => (
          <div key={key} className="flex items-center gap-2">
            <span
              aria-hidden="true"
              className={cn('size-1.5 shrink-0 rounded-full', meta.dot)}
            />
            <span className="flex-1 text-xs text-muted-foreground">
              {meta.label}
            </span>
            <Badge
              variant="outline"
              className={cn('font-semibold tabular-nums', meta.text)}
            >
              {counts[key]}
            </Badge>
          </div>
        ))}
      </div>

      <Separator className="my-2 opacity-20" />
      <p className="text-xs text-muted-foreground">
        {deviceCount} device{deviceCount === 1 ? '' : 's'} · double-click to
        open
      </p>
    </div>
  )
}
