'use client'

import Link from 'next/link'
import { formatDistanceToNow } from 'date-fns'
import { DropdownMenuItem } from '@/components/ui/dropdown-menu'
import { cn } from '@/lib/utils'
import {
  NOTIFICATION_SEVERITY_LABEL,
  notificationDotClass,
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
          <span className="flex w-full items-start gap-2">
            {/* Same §5 status dot as a model row — the level is a colour,
                not a word. */}
            <span
              aria-hidden="true"
              className={cn(
                'mt-1.5 size-2 shrink-0 rounded-full',
                notificationDotClass({
                  severity: item.severity,
                  toStatus: null,
                }),
              )}
            />
            <span className="sr-only">
              {NOTIFICATION_SEVERITY_LABEL[item.severity]}
            </span>
            {!item.read && <span className="sr-only">unread</span>}
            <span
              className={cn(
                'min-w-0 flex-1 break-words text-sm',
                item.read ? 'font-medium' : 'font-semibold',
              )}
            >
              {userNotificationTitle(item)}
            </span>
          </span>
          <span className="w-full pl-4 text-xs text-muted-foreground">
            {userNotificationDetail(item)} · {relative}
          </span>
        </Link>
      </DropdownMenuItem>
    </div>
  )
}
