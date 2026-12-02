'use client'

import { Bell, Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import {
  TooltipContent,
  TooltipTrigger,
  Tooltip,
} from '@/components/ui/tooltip'
import { Badge } from '@/components/ui/badge'
import { useNotifications } from '@/hooks/notifications/use-notifications'
import { useUserNotifications } from '@/hooks/notifications/use-user-notifications'
import { useActivityFeed } from '@/hooks/notifications/use-activity-feed'
import { NotificationRow } from './notification-row'
import { AccountNotificationRow } from './account-notification-row'
import { ActivityNotificationRow } from './activity-notification-row'
import { groupNotifications } from '@/lib/notification-group'
import { mergeBellActivity, newestCreatedAt } from '@/lib/bell-activity'

/** Account notices pinned at the top of the bell; older ones stay in the
 *  data but would only crowd the model alerts below. */
const ACCOUNT_NOTICES_SHOWN = 3

/**
 * The bell is the PLATFORM's activity — plans, workspaces, members, data
 * sources, quotas — plus the model events that are not health alerts (a
 * retrain finished, a version promoted, a deploy that could not start).
 * Model HEALTH (critical, warning, frozen, recovered) is not here: it lives
 * on the Overview, the sidebar and the model's Monitoring tab, and still
 * goes to Teams / e-mail. Admins also see the platform-wide events.
 *
 * Two feeds, ONE read watermark: opening the bell marks read, and Clear all
 * clears, up to the newest time across both lists.
 *
 * MODEL-SERVE-022-D10/D11/T08. Replaces the mock notifications this
 * component used to render (T07 audit_findings) with the real event feed —
 * the SAME `NotificationEvent` rows Teams/e-mail deliveries reference,
 * never a client-side derivation from `buildAlerts`. The badge counts
 * UNREAD EVENTS ("what changed"), never current alerts — that count stays
 * on the sidebar Alerts item and the navbar status pill, both untouched.
 */
export function NavbarNotifications() {
  const {
    unreadCount,
    items,
    loading,
    loadItems,
    markAllRead,
    dismiss,
    clearAll,
    muteModel,
  } = useNotifications()
  const account = useUserNotifications()
  const activity = useActivityFeed()
  const accountShown = account.items.slice(0, ACCOUNT_NOTICES_SHOWN)
  // "Needs attention" = still-open model problems (a deploy that could not
  // start, a retrain that failed); "Activity" = platform events and the
  // rest of the model lifecycle, in one newest-first list.
  const groups = groupNotifications(items)
  const activityEntries = mergeBellActivity(activity.items, groups.activity)
  // The badge counts every source; the model feed's own count is untouched.
  const totalUnread = unreadCount + account.unreadCount + activity.unreadCount
  const hasAnything = items.length > 0 || activity.items.length > 0

  return (
    <DropdownMenu
      onOpenChange={open => {
        if (!open) return
        if (account.unreadCount > 0) void account.markAllRead()
        // Load both, then mark read only up to the newest event shown in
        // EITHER list (one shared watermark).
        void Promise.all([loadItems(), activity.loadItems()]).then(
          ([model, platform]) => {
            const newest = newestCreatedAt(model ?? [], platform ?? [])
            if (!newest) return
            void markAllRead(newest)
            activity.acknowledge()
          },
        )
      }}
    >
      <Tooltip delayDuration={0}>
        <TooltipTrigger asChild>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="icon"
              className="relative h-9 w-9 cursor-pointer text-muted-foreground transition-colors duration-150 hover:text-foreground"
            >
              <Bell className="h-5 w-5" />
              {totalUnread > 0 && (
                <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-red-500 px-1 text-[10px] font-medium text-white">
                  {totalUnread > 99 ? '99+' : totalUnread}
                </span>
              )}
            </Button>
          </DropdownMenuTrigger>
        </TooltipTrigger>
        <TooltipContent side="bottom">
          {totalUnread > 0
            ? `${totalUnread} unread notification${totalUnread === 1 ? '' : 's'}`
            : 'Notifications'}
        </TooltipContent>
      </Tooltip>

      <DropdownMenuContent align="end" className="w-96">
        <div className="flex items-center justify-between gap-2 pr-1">
          <DropdownMenuLabel className="flex items-center gap-2">
            <span>Notifications</span>
            {totalUnread > 0 && (
              <Badge variant="secondary" className="text-xs">
                {totalUnread} new
              </Badge>
            )}
          </DropdownMenuLabel>
          {hasAnything && (
            // Hides this user's history only; nothing is muted, no toast.
            <DropdownMenuItem
              onSelect={e => {
                e.preventDefault()
                void clearAll(newestCreatedAt(items, activity.items))
                activity.clearLocal()
              }}
              className="cursor-pointer h-7 px-2 text-xs text-muted-foreground"
            >
              Clear all
            </DropdownMenuItem>
          )}
        </div>
        <DropdownMenuSeparator />
        <div className="max-h-[28rem] overflow-y-auto">
          {accountShown.map(notice => (
            <AccountNotificationRow key={notice.id} item={notice} />
          ))}
          {loading && !hasAnything ? (
            <div className="flex items-center justify-center py-6">
              <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
            </div>
          ) : !hasAnything ? (
            accountShown.length === 0 && (
              <p className="px-3 py-6 text-center text-xs text-muted-foreground">
                Nothing new.
              </p>
            )
          ) : (
            <>
              {groups.attention.length > 0 && (
                <section aria-label="Needs attention">
                  <DropdownMenuLabel className="px-3 pb-1 pt-2 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                    Needs attention
                  </DropdownMenuLabel>
                  {groups.attention.map(item => (
                    <NotificationRow
                      key={item.id}
                      item={item}
                      needsAttention
                      onDismiss={target => void dismiss(target)}
                      onMute={modelId => void muteModel(modelId)}
                    />
                  ))}
                </section>
              )}
              {activityEntries.length > 0 && (
                <section aria-label="Activity">
                  <DropdownMenuLabel className="px-3 pb-1 pt-2 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                    Activity
                  </DropdownMenuLabel>
                  {activityEntries.map(entry =>
                    entry.source === 'platform' ? (
                      <ActivityNotificationRow
                        key={`p-${entry.item.id}`}
                        item={entry.item}
                        onDismiss={target => void activity.dismiss(target)}
                      />
                    ) : (
                      <NotificationRow
                        key={`m-${entry.item.id}`}
                        item={entry.item}
                        onDismiss={target => void dismiss(target)}
                        onMute={modelId => void muteModel(modelId)}
                      />
                    ),
                  )}
                </section>
              )}
            </>
          )}
        </div>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
