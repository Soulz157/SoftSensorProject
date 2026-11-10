'use client'

import Link from 'next/link'
import { formatDistanceToNow } from 'date-fns'
import { DropdownMenuItem } from '@/components/ui/dropdown-menu'
import { cn } from '@/lib/utils'
import {
  NOTIFICATION_SEVERITY_CLASS,
  NOTIFICATION_SEVERITY_LABEL,
} from '@/lib/notification-severity-style'
import {
  PLANS_HREF,
  userNotificationDetail,
  userNotificationTitle,
} from '@/lib/user-notification'
import type { UserNotificationItem } from '@/services/user-notification'

/**
 * One account notice in the bell (today: a subscription ending or ended).
 * The whole row is a link to Plans & Billing; unlike a model alert there is
 * nothing to expand, mute or dismiss.
 */
export function AccountNotificationRow({
  item,
}: {
  item: UserNotificationItem
}) {
  const relative = formatDistanceToNow(new Date(item.createdAt), {
    addSuffix: true,
  })

  return (
    <div
      className={cn(
        'border-b border-border/60 last:border-b-0',
        !item.read && 'bg-primary/5',
      )}
    >
      <DropdownMenuItem asChild className="cursor-pointer p-3">
        <Link
          href={PLANS_HREF}
          className="flex w-full flex-col items-start gap-1"
        >
          <span className="flex w-full items-start gap-1.5">
            {!item.read && (
              <span
                className="mt-1.5 size-2 shrink-0 rounded-full bg-primary"
                aria-label="unread"
              />
            )}
            <span className="min-w-0 flex-1 break-words text-sm font-medium">
              {userNotificationTitle(item)}
            </span>
            <span
              className={cn(
                'inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-[11px] font-medium',
                NOTIFICATION_SEVERITY_CLASS[item.severity],
              )}
            >
              {NOTIFICATION_SEVERITY_LABEL[item.severity]}
            </span>
          </span>
          <span className="w-full text-xs text-muted-foreground">
            {userNotificationDetail(item)} · {relative}
          </span>
        </Link>
      </DropdownMenuItem>
    </div>
  )
}
