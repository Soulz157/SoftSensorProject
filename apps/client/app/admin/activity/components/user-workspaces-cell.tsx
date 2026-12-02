'use client'

import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover'
import { splitWorkspaces, workspaceRoleLabel } from '@/lib/admin-activity'
import { cn } from '@/lib/utils'
import { workspaceColors } from '@/store/workspace'
import type { UserWorkspace } from '@/types'

/** Chips shown inline; the rest sit behind "+N". */
const MAX_CHIPS = 3

function WorkspaceChip({ ws }: { ws: UserWorkspace }) {
  const dot = workspaceColors.find(c => c.id === ws.color)?.bg ?? 'bg-slate-500'
  const active = ws.actions7d > 0
  return (
    <span
      className="inline-flex max-w-full items-center gap-1.5 rounded-md bg-muted px-2 py-0.5 text-xs"
      title={
        ws.lastActionAt
          ? `Last action ${new Date(ws.lastActionAt).toLocaleString()}`
          : undefined
      }
    >
      <span aria-hidden className={cn('size-2 shrink-0 rounded-full', dot)} />
      <span
        className={cn(
          'truncate',
          active ? 'font-medium text-foreground' : 'text-muted-foreground',
        )}
      >
        {ws.name}
      </span>
      <span className="shrink-0 text-muted-foreground">
        {workspaceRoleLabel(ws.role)}
      </span>
      {active && (
        <span className="shrink-0 font-mono tabular-nums text-foreground">
          {ws.actions7d} {ws.actions7d === 1 ? 'action' : 'actions'}
        </span>
      )}
    </span>
  )
}

/**
 * Where a user is, and where they actually worked in the last 7 days: one chip
 * per workspace (identity colour, name, role, actions). Workspaces worked in
 * come first and read stronger; memberships with no work stay muted.
 */
export function UserWorkspacesCell({
  workspaces,
}: {
  workspaces: UserWorkspace[]
}) {
  if (workspaces.length === 0) {
    return (
      <span className="text-sm text-muted-foreground">
        <span aria-hidden>—</span>
        <span className="sr-only">No workspace</span>
      </span>
    )
  }

  const { shown, hidden } = splitWorkspaces(workspaces, MAX_CHIPS)
  return (
    <ul className="flex flex-wrap items-center gap-1.5">
      {shown.map(ws => (
        <li key={ws.id} className="max-w-full min-w-0">
          <WorkspaceChip ws={ws} />
        </li>
      ))}
      {hidden.length > 0 && (
        <li>
          <Popover>
            <PopoverTrigger
              className="rounded-md px-1.5 py-0.5 text-xs text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
              aria-label={`Show ${hidden.length} more workspaces`}
            >
              +{hidden.length}
            </PopoverTrigger>
            <PopoverContent align="start" className="w-auto max-w-sm p-2">
              <ul className="flex flex-col gap-1.5">
                {hidden.map(ws => (
                  <li key={ws.id}>
                    <WorkspaceChip ws={ws} />
                  </li>
                ))}
              </ul>
            </PopoverContent>
          </Popover>
        </li>
      )}
    </ul>
  )
}
