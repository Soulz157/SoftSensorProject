'use client'

import Link from 'next/link'
import { formatDistanceToNow } from 'date-fns'
import {
  Building2,
  CalendarClock,
  CreditCard,
  Database,
  Gauge,
  Info,
  Trash2,
  UserCog,
  UserMinus,
  UserPlus,
  X,
  type LucideIcon,
} from 'lucide-react'
import { DropdownMenuItem } from '@/components/ui/dropdown-menu'
import { cn } from '@/lib/utils'
import type { ActivityItem } from '@/services/activity-feed'

/** The icon says WHAT KIND of thing happened; its tile is neutral on
 *  purpose — status colours (red / amber / green / grey / purple) are
 *  reserved for plant and model status, and a member joining is not one. */
const KIND_ICON: Record<string, LucideIcon> = {
  PLAN_ASSIGNED: CreditCard,
  USER_PLAN_EXPIRING: CreditCard,
  USER_PLAN_EXPIRED: CreditCard,
  ADDED_TO_WORKSPACE: UserPlus,
  MEMBER_JOINED: UserPlus,
  USER_REGISTERED: UserPlus,
  REMOVED_FROM_WORKSPACE: UserMinus,
  MEMBER_REMOVED: UserMinus,
  MEMBER_LEFT: UserMinus,
  WORKSPACE_ROLE_CHANGED: UserCog,
  WORKSPACE_UPDATED: Building2,
  WORKSPACE_CREATED: Building2,
  WORKSPACE_DELETED: Trash2,
  DATA_SOURCE_SHARED: Database,
  DATA_SOURCE_UNSHARED: Database,
  DAILY_SUMMARY: CalendarClock,
  WORKSPACE_AT_LIMIT: Gauge,
}

/** The icon as an element (not a component picked during render). */
export function kindIcon(kind: string, className: string) {
  const Icon = KIND_ICON[kind] ?? Info
  return <Icon className={className} />
}

interface Props {
  item: ActivityItem
  onDismiss: (item: ActivityItem) => void
}

/**
 * One platform-activity row in the bell: an icon for the kind of event, the
 * server's one-line headline, and "time ago". The whole line is a link when
 * there is somewhere to go (a deleted workspace has nowhere). Remove is a
 * sibling menu item, never a button inside the link (invalid HTML, and
 * unreachable by keyboard in a menu), and keeps the menu open like the model
 * rows' Remove does.
 *
 * Events for admins carry a small "Admin" tag, so an admin can tell the
 * platform-wide ones from what happened in their own workspaces.
 */
export function ActivityNotificationRow({ item, onDismiss }: Props) {
  const relative = formatDistanceToNow(new Date(item.createdAt), {
    addSuffix: true,
  })

  const body = (
    <span className="flex w-full items-start gap-2">
      <span
        aria-hidden="true"
        className="flex size-6 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground"
      >
        {kindIcon(item.kind, 'size-3.5')}
      </span>
      {item.unread && <span className="sr-only">unread</span>}
      <span className="min-w-0 flex-1">
        <span
          className={cn(
            'line-clamp-2 block break-words text-sm',
            item.unread ? 'font-semibold' : 'font-medium',
          )}
        >
          {item.headline}
        </span>
        <span className="mt-0.5 flex items-center gap-1.5 text-xs text-muted-foreground">
          {item.audience === 'ADMIN' && (
            <span className="inline-flex items-center rounded-full border border-border px-1.5 text-[10px] font-medium">
              Admin
            </span>
          )}
          <span>{relative}</span>
        </span>
      </span>
    </span>
  )

  return (
    <div className="border-b border-border/60 last:border-b-0">
      <div
        className={cn(
          'flex items-start gap-0.5 rounded-md',
          item.unread && 'bg-primary/5',
        )}
      >
        <div className="min-w-0 flex-1">
          {item.href ? (
            <DropdownMenuItem asChild className="cursor-pointer p-3">
              <Link href={item.href} className="flex w-full">
                {body}
              </Link>
            </DropdownMenuItem>
          ) : (
            <DropdownMenuItem
              // Nothing to open: selecting it just keeps the bell as it is.
              onSelect={e => e.preventDefault()}
              className="p-3"
            >
              {body}
            </DropdownMenuItem>
          )}
        </div>
        <div className="flex shrink-0 items-center pt-2 pr-1">
          <DropdownMenuItem
            aria-label={`Remove notification: ${item.headline}`}
            title="Remove"
            onSelect={e => {
              e.preventDefault()
              onDismiss(item)
            }}
            className="size-7 cursor-pointer justify-center p-0 text-muted-foreground"
          >
            <X className="size-3.5" />
          </DropdownMenuItem>
        </div>
      </div>
    </div>
  )
}
