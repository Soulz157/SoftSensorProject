import Link from 'next/link'
import Image from 'next/image'
import {
  Building2,
  ChevronDown,
  ChevronRight,
  Database,
  Plus,
  SlidersHorizontal,
  TriangleAlert,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { workspaceIcons, workspaceColors } from '@/store/workspace'
import type { Workspace, WorkspaceIconProps } from '@/types'
import { type SidebarLogic } from '@/hooks/layout/use-sidebar'
import {
  isWorkspaceInAlarm,
  workspaceAlertLinkCount,
  WORKSPACE_ROWS_VISIBLE,
} from '@/lib/sidebar-workspaces'
import { SIDEBAR_ROW_ACTIVE, SIDEBAR_ROW_IDLE } from './sidebar-nav'

function WorkspaceIcon({ iconId, colorId }: WorkspaceIconProps) {
  const selectedIcon = workspaceIcons.find(item => item.id === iconId)
  const Icon = selectedIcon?.icon
  const selectedColor = workspaceColors.find(item => item.id === colorId)
  const bgClass = selectedColor?.bg || 'bg-slate-500'

  return (
    <span
      className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-xs font-semibold text-white ${bgClass}`}
    >
      {Icon ? (
        <Icon className="h-3.5 w-3.5" />
      ) : (
        <span>{iconId?.charAt(0)?.toUpperCase() || '?'}</span>
      )}
    </span>
  )
}

function WorkspaceTile({ ws }: { ws: Workspace }) {
  return ws.thumbnailUrl ? (
    <Image
      src={`${process.env.NEXT_PUBLIC_API_URL}${ws.thumbnailUrl}`}
      alt=""
      width={24}
      height={24}
      unoptimized={true}
      className="h-6 w-6 shrink-0 rounded-md object-cover"
    />
  ) : (
    <WorkspaceIcon colorId={ws.color || 'slate'} iconId={ws.icon || 'box'} />
  )
}

/** One row (40px) plus the list gap. */
const ROW_PX = 44
/** The open workspace's three links. */
const LINKS_PX = 128

interface SidebarWorkspacesProps {
  isCollapsed: boolean
  logic: SidebarLogic
  onClose: () => void
  onCreateWorkspace: () => void
}

/**
 * The Workspaces section, under the main menu. Four rows show at once and
 * the rest scroll, so a red dot (equipment or a model in alarm) is visible
 * without opening anything. A row's name opens the workspace; its chevron
 * drops its links down: Data Management, Alerts, Workspace Settings.
 */
export function SidebarWorkspaces({
  onCreateWorkspace,
  isCollapsed,
  logic,
  onClose,
}: SidebarWorkspacesProps) {
  const {
    workspaces,
    abnormalModelsByWorkspace,
    dataIssuesByWorkspace,
    alertingWorkspaces,
    expandedWorkspace,
    toggleWorkspace,
    pathname,
  } = logic

  const routeActive = (id: string) =>
    pathname.startsWith(`/plants/${id}`) ||
    pathname.startsWith(`/analytics/${id}`) ||
    pathname.startsWith(`/workspaces/${id}/`)
  const hasOpenRow = workspaces.some(w => w.id === expandedWorkspace)
  const maxHeight =
    WORKSPACE_ROWS_VISIBLE * ROW_PX +
    (hasOpenRow && !isCollapsed ? LINKS_PX : 0)

  if (isCollapsed) {
    return (
      <section
        aria-label="Workspaces"
        className="space-y-1 border-t border-sidebar-border pt-3"
      >
        <div
          className="space-y-1 overflow-y-auto overscroll-contain"
          style={{ maxHeight }}
        >
          {workspaces.map(ws => (
            <Link
              key={ws.id}
              href={`/plants/${ws.id}`}
              onClick={onClose}
              title={ws.name}
              aria-label={ws.name}
              className={cn(
                'relative flex w-full items-center justify-center rounded-xl p-2.5 transition-colors',
                routeActive(ws.id) ? SIDEBAR_ROW_ACTIVE : SIDEBAR_ROW_IDLE,
              )}
            >
              <WorkspaceTile ws={ws} />
              {isWorkspaceInAlarm(
                ws,
                abnormalModelsByWorkspace,
                dataIssuesByWorkspace,
              ) && (
                <span className="absolute right-1 top-1 h-2 w-2 rounded-full bg-red-500 ring-2 ring-sidebar" />
              )}
            </Link>
          ))}
        </div>
        <button
          type="button"
          onClick={onCreateWorkspace}
          title="Create workspace"
          aria-label="Create workspace"
          className={cn(
            'flex w-full cursor-pointer items-center justify-center rounded-xl p-2.5',
            SIDEBAR_ROW_IDLE,
          )}
        >
          <Plus className="h-4 w-4" />
        </button>
      </section>
    )
  }

  return (
    <section
      aria-labelledby="sidebar-workspaces-heading"
      className="space-y-1.5 border-t border-sidebar-border pt-3"
    >
      <div className="flex items-center gap-2 pl-3 pr-1">
        <Link
          id="sidebar-workspaces-heading"
          href="/workspaces"
          onClick={onClose}
          className="text-[11px] font-semibold uppercase tracking-wider text-sidebar-foreground/60 transition-colors hover:text-sidebar-foreground"
        >
          Workspaces
        </Link>
        {alertingWorkspaces > 0 && (
          <span className="inline-flex items-center gap-1 rounded-full bg-red-500/10 px-1.5 py-px text-[11px] font-semibold text-red-700 dark:text-red-400">
            <span className="h-1.5 w-1.5 rounded-full bg-red-500" />
            {alertingWorkspaces} {alertingWorkspaces === 1 ? 'Alert' : 'Alerts'}
          </span>
        )}
        <button
          type="button"
          onClick={onCreateWorkspace}
          title="Create workspace"
          aria-label="Create workspace"
          className="ml-auto flex h-6 w-6 cursor-pointer items-center justify-center rounded-md border border-sidebar-border bg-card text-sidebar-foreground/70 transition-colors hover:text-sidebar-foreground"
        >
          <Plus className="h-3.5 w-3.5" />
        </button>
      </div>

      {workspaces.length === 0 ? (
        <div className="flex flex-col items-center gap-3 px-3 py-4">
          <div className="flex items-center gap-2 text-sm text-sidebar-foreground/60">
            <Building2 className="h-4 w-4 shrink-0" />
            <span>No workspaces</span>
          </div>
          <Button
            onClick={onCreateWorkspace}
            variant="outline"
            size="sm"
            className="h-8 w-full cursor-pointer gap-2 border-dashed text-xs"
          >
            <Plus className="h-3.5 w-3.5" />
            Create Workspace
          </Button>
        </div>
      ) : (
        <div
          role="list"
          aria-label="Workspaces"
          className="space-y-1 overflow-y-auto overscroll-contain"
          style={{ maxHeight }}
        >
          {workspaces.map(ws => {
            const open = expandedWorkspace === ws.id
            const alarm = isWorkspaceInAlarm(
              ws,
              abnormalModelsByWorkspace,
              dataIssuesByWorkspace,
            )
            const links = [
              {
                href: `/analytics/${ws.id}`,
                icon: <Database className="h-3.5 w-3.5 shrink-0" />,
                label: 'Data Management',
                count: 0,
              },
              {
                href: `/workspaces/${ws.id}/alerts`,
                icon: <TriangleAlert className="h-3.5 w-3.5 shrink-0" />,
                label: 'Alerts',
                count: workspaceAlertLinkCount(
                  ws,
                  dataIssuesByWorkspace[ws.id] ?? 0,
                ),
              },
              {
                href: `/workspaces/${ws.id}/settings`,
                icon: <SlidersHorizontal className="h-3.5 w-3.5 shrink-0" />,
                label: 'Workspace Settings',
                count: 0,
              },
            ]
            return (
              <div key={ws.id} role="listitem">
                <div
                  className={cn(
                    'flex h-10 items-center rounded-xl pr-1.5 transition-colors',
                    routeActive(ws.id) ? SIDEBAR_ROW_ACTIVE : SIDEBAR_ROW_IDLE,
                  )}
                >
                  <Link
                    href={`/plants/${ws.id}`}
                    onClick={onClose}
                    className="flex h-full min-w-0 flex-1 items-center gap-2.5 pl-3 text-sm"
                  >
                    <WorkspaceTile ws={ws} />
                    <span className="flex-1 truncate">{ws.name}</span>
                    {alarm && (
                      <span className="h-2 w-2 shrink-0 rounded-full bg-red-500">
                        <span className="sr-only">in alarm</span>
                      </span>
                    )}
                  </Link>
                  <button
                    type="button"
                    onClick={() => toggleWorkspace(ws.id)}
                    aria-expanded={open}
                    aria-label={`${open ? 'Hide' : 'Show'} ${ws.name} links`}
                    className="ml-1 flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-md text-sidebar-foreground/60 transition-colors hover:bg-sidebar-accent hover:text-sidebar-foreground"
                  >
                    <ChevronDown
                      className={cn(
                        'h-4 w-4 transition-transform duration-200',
                        open && 'rotate-180',
                      )}
                    />
                  </button>
                </div>
                {open && (
                  <div className="mb-1 ml-[23px] mt-1 space-y-1 border-l border-sidebar-border pl-3">
                    {links.map(link => {
                      const active = pathname.startsWith(link.href)
                      return (
                        <Link
                          key={link.href}
                          href={link.href}
                          onClick={onClose}
                          aria-current={active ? 'page' : undefined}
                          className={cn(
                            'flex h-9 items-center gap-2 rounded-lg px-3 text-[13px] transition-colors',
                            active
                              ? 'bg-sidebar-accent font-semibold text-sidebar-foreground'
                              : SIDEBAR_ROW_IDLE,
                          )}
                        >
                          {link.icon}
                          <span className="truncate">{link.label}</span>
                          {link.count > 0 && (
                            <span className="ml-auto flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-red-600 px-1.5 text-[11px] font-semibold tabular-nums text-white">
                              {link.count}
                            </span>
                          )}
                        </Link>
                      )
                    })}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}

      {workspaces.length > 0 && (
        <Link
          href="/workspaces"
          onClick={onClose}
          className="flex items-center gap-1 px-3 py-1 text-xs font-medium text-primary hover:underline"
        >
          View all {workspaces.length} workspaces
          <ChevronRight className="h-3 w-3" />
        </Link>
      )}
    </section>
  )
}
