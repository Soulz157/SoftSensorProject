'use client'

import { useId } from 'react'
import { formatDistanceToNow } from 'date-fns'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { WorkspaceIconTile } from '@/components/workspace/workspace-parts'
import type { ActivitySummary } from '@/types'

/**
 * The workspaces people actually worked in over the last 7 days, busiest
 * first: how many people, how many actions, and when the last one was.
 * Built from each workspace's own activity log, not from sign-ins.
 */
export function WorkspaceActivityCard({
  summary,
  error,
  onRetry,
}: {
  summary: ActivitySummary | null
  error: string | null
  onRetry: () => void
}) {
  const headingId = useId()
  const loading = summary === null && error === null
  const rows = summary?.workspaces ?? []

  return (
    <section
      aria-labelledby={headingId}
      aria-busy={loading}
      className="space-y-3 rounded-xl bg-card p-4 ring-1 ring-foreground/10"
    >
      <div className="space-y-0.5">
        <h2 id={headingId} className="text-base font-medium">
          Workspace activity
        </h2>
        <p className="text-xs text-muted-foreground">
          Where people worked in the last 7 days, busiest first.
        </p>
      </div>

      {loading ? (
        <>
          <p role="status" className="sr-only">
            Loading workspace activity
          </p>
          <ul aria-hidden className="space-y-2.5">
            {[0, 1, 2, 3].map(i => (
              <li key={i}>
                <Skeleton className="h-8 w-full" />
              </li>
            ))}
          </ul>
        </>
      ) : error ? (
        <div role="alert" className="space-y-2 text-sm">
          <p className="text-muted-foreground">{error}</p>
          <Button variant="outline" size="sm" onClick={onRetry}>
            Try again
          </Button>
        </div>
      ) : rows.length === 0 ? (
        <p className="py-6 text-center text-sm text-muted-foreground">
          No workspace activity in the last 7 days.
        </p>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Workspace</TableHead>
              <TableHead className="text-right">People</TableHead>
              <TableHead className="text-right">Actions</TableHead>
              <TableHead className="text-right">Last action</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map(ws => (
              <TableRow key={ws.id}>
                <TableCell>
                  <span className="flex min-w-0 items-center gap-2.5">
                    <WorkspaceIconTile
                      iconId={ws.icon}
                      colorId={ws.color}
                      className="size-7 rounded-md [&_svg]:size-4"
                    />
                    <span className="truncate text-sm font-medium">
                      {ws.name}
                    </span>
                  </span>
                </TableCell>
                <TableCell className="text-right font-mono text-sm tabular-nums">
                  {ws.activeUsers}
                </TableCell>
                <TableCell className="text-right font-mono text-sm tabular-nums">
                  {ws.actions7d}
                </TableCell>
                <TableCell className="text-right text-sm text-muted-foreground">
                  {ws.lastActionAt
                    ? formatDistanceToNow(new Date(ws.lastActionAt), {
                        addSuffix: true,
                      })
                    : '—'}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </section>
  )
}
