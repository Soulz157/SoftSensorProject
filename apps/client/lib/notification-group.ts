import type { NotificationEventItem } from '@/types'

export interface NotificationGroups {
  /** Problems still open: each model's NEWEST loaded event on an axis
   *  (monitoring / deploy / versions), when that event is WARNING or
   *  CRITICAL. */
  attention: NotificationEventItem[]
  /** Everything else, newest first — routine actions, recoveries, and
   *  problems a newer event for the same model has since superseded. */
  activity: NotificationEventItem[]
}

/**
 * Splits the bell into "Needs attention" and "Activity". An alert drops out
 * of attention as soon as anything newer happens to that model (it
 * recovered, was stopped, eased to warning…), so the top section only ever
 * lists what is wrong NOW. Judged within the loaded page only — an older
 * event beyond it cannot be checked, and a model's newest event is always
 * on the page because the feed is newest-first.
 *
 * Expects the feed's own newest-first order and keeps it. Pure.
 */
export function groupNotifications(
  items: readonly NotificationEventItem[],
): NotificationGroups {
  // Per model AND axis: only a newer event on the SAME axis settles a
  // problem (recovered clears a monitoring alert, started clears a failed
  // deploy, retrain succeeded clears retrain failed). A retrain or promote
  // must not hide a model that is still critical.
  const seen = new Set<string>()
  const attention: NotificationEventItem[] = []
  const activity: NotificationEventItem[] = []
  for (const item of items) {
    const key = `${item.modelId}:${item.axis ?? 'NONE'}`
    const newest = !seen.has(key)
    seen.add(key)
    // MODEL-HEALTH-V2. A problem someone already owns or silenced is not
    // waiting on anyone: it reads under Activity with its label.
    if (newest && item.severity !== 'INFO' && !item.handled) {
      attention.push(item)
    } else activity.push(item)
  }
  return { attention, activity }
}
