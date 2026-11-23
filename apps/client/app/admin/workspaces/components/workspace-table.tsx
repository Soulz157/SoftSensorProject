'use client'

import { useState } from 'react'
import Link from 'next/link'
import { formatDistanceToNow } from 'date-fns'
import { Settings } from 'lucide-react'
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
import {
  CountValue,
  StatusPill,
  WorkspaceIconTile,
} from '@/components/workspace/workspace-parts'
import { useAdminWorkspaces } from '@/hooks/admin/use-admin-workspaces'
import {
  equipmentDetail,
  needsAttention,
  ownerName,
} from '@/lib/admin-dashboard'
import { cn } from '@/lib/utils'
import type { AdminWorkspace } from '@/types'

const LIMIT = 10

/** Same tile as the dashboard and sidebar, one size down for a table row. */
function RowIcon({ ws }: { ws: AdminWorkspace }) {
  return (
    <WorkspaceIconTile
      iconId={ws.icon}
      colorId={ws.color}
      className="size-8 rounded-md [&_svg]:size-4"
    />
  )
}

/**
 * Equipment status, the dashboard's rule: a workspace with nothing to monitor
 * is "No equipment" (a green Normal would claim a check that never happened),
 * and one whose server did not say reads "—", never a guessed Normal.
 */
function EquipmentCell({ ws }: { ws: AdminWorkspace }) {
  const detail = equipmentDetail(ws)
  if (ws.status === undefined) {
    return (
      <span className="text-sm text-muted-foreground">
        <span aria-hidden>—</span>
        <span className="sr-only">unknown</span>
      </span>
    )
  }
  if (ws.nodeCount === 0) {
    return <span className="text-sm text-muted-foreground">No equipment</span>
  }
  return (
    <div className="flex flex-col items-start gap-0.5">
      <StatusPill status={needsAttention(ws) ? 'abnormal' : 'normal'} />
      {detail && (
        <span className="text-xs text-muted-foreground">{detail}</span>
      )}
    </div>
  )
}

function WorkspaceRowsSkeleton() {
  return (
    <>
      {Array.from({ length: LIMIT }).map((_, i) => (
        <TableRow key={i}>
          <TableCell>
            <div className="flex items-center gap-2.5">
              <Skeleton className="size-8 rounded-md" />
              <Skeleton className="h-4 w-32" />
            </div>
          </TableCell>
          <TableCell>
            <Skeleton className="h-4 w-28" />
            <Skeleton className="mt-1 h-3 w-40" />
          </TableCell>
          <TableCell>
            <Skeleton className="h-6 w-20 rounded-full" />
          </TableCell>
          {[0, 1, 2].map(n => (
            <TableCell key={n}>
              <Skeleton className="ml-auto h-4 w-6" />
            </TableCell>
          ))}
          <TableCell>
            <Skeleton className="h-4 w-20" />
          </TableCell>
          <TableCell>
            <Skeleton className="size-8 rounded-md" />
          </TableCell>
        </TableRow>
      ))}
    </>
  )
}

interface WorkspaceTableProps {
  search: string
}

export function WorkspaceTable({ search }: WorkspaceTableProps) {
  const [page, setPage] = useState(1)

  const { data, loading, isFetching } = useAdminWorkspaces({
    page,
    limit: LIMIT,
    search: search || undefined,
  })

  const total = data?.total ?? 0
  const totalPages = Math.ceil(total / LIMIT) || 1
  const items = data?.items ?? []

  return (
    <div>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Workspace</TableHead>
            <TableHead>Owner</TableHead>
            <TableHead>Equipment</TableHead>
            <TableHead className="text-right">Models</TableHead>
            <TableHead className="text-right">Plants</TableHead>
            <TableHead className="text-right">Datasets</TableHead>
            <TableHead>Created</TableHead>
            <TableHead className="w-10">
              <span className="sr-only">Settings</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody
          className={cn(
            'transition-opacity duration-200',
            isFetching && data !== null && 'opacity-60',
          )}
        >
          {loading ? (
            <WorkspaceRowsSkeleton />
          ) : items.length === 0 ? (
            <TableRow>
              <TableCell
                colSpan={8}
                className="py-8 text-center text-sm text-muted-foreground"
              >
                No workspaces found.
              </TableCell>
            </TableRow>
          ) : (
            items.map(ws => (
              <TableRow key={ws.id}>
                <TableCell>
                  <div className="flex min-w-0 items-center gap-2.5">
                    <RowIcon ws={ws} />
                    <span className="truncate text-sm font-medium text-foreground">
                      {ws.name}
                    </span>
                  </div>
                </TableCell>
                <TableCell>
                  <p className="text-sm font-medium text-foreground">
                    {ownerName(ws.owner)}
                  </p>
                  {/* The name falls back to the e-mail; do not print it twice. */}
                  {ownerName(ws.owner) !== ws.owner.email && (
                    <p className="text-xs text-muted-foreground">
                      {ws.owner.email}
                    </p>
                  )}
                </TableCell>
                <TableCell>
                  <EquipmentCell ws={ws} />
                </TableCell>
                <TableCell className="text-right">
                  <CountValue value={ws.modelsCount} label="models" />
                </TableCell>
                <TableCell className="text-right">
                  <CountValue value={ws.plantsCount} label="plants" />
                </TableCell>
                <TableCell className="text-right">
                  <CountValue value={ws.datasetsCount} label="datasets" />
                </TableCell>
                <TableCell className="text-sm whitespace-nowrap text-muted-foreground">
                  <time dateTime={ws.createdAt}>
                    {formatDistanceToNow(new Date(ws.createdAt), {
                      addSuffix: true,
                    })}
                  </time>
                </TableCell>
                <TableCell>
                  <Link
                    href={`/admin/workspaces/${ws.id}/settings`}
                    aria-label={`Settings for ${ws.name}`}
                    title="Workspace settings"
                    className="inline-flex size-8 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                  >
                    <Settings className="size-4" aria-hidden />
                  </Link>
                </TableCell>
              </TableRow>
            ))
          )}
        </TableBody>
      </Table>

      <div className="flex items-center justify-between border-t border-border px-4 py-3">
        <span className="flex items-center gap-2 text-xs text-muted-foreground">
          Page {page} of {totalPages}
          {isFetching && data !== null && (
            <span className="inline-block h-3 w-3 animate-spin rounded-full border-2 border-muted-foreground border-t-transparent" />
          )}
        </span>
        <div className="flex items-center gap-2">
          <Button
            size="sm"
            variant="outline"
            className="cursor-pointer"
            onClick={() => setPage(p => Math.max(1, p - 1))}
            disabled={page === 1 || isFetching}
          >
            Prev
          </Button>
          <Button
            size="sm"
            variant="outline"
            className="cursor-pointer"
            onClick={() => setPage(p => p + 1)}
            disabled={page >= totalPages || isFetching}
          >
            Next
          </Button>
        </div>
      </div>
    </div>
  )
}
