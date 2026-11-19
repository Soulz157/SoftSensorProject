import type { ActivityItem } from '@/services/activity-feed'
import type { NotificationEventItem } from '@/types'

/** One row of the bell's Activity section: a platform event, or a model
 *  lifecycle event (a retrain finished, a version promoted…). */
export type BellEntry =
  | { source: 'platform'; item: ActivityItem }
  | { source: 'model'; item: NotificationEventItem }

/**
 * The Activity section: platform events and the model events that are not
 * waiting on anyone, in ONE newest-first list. Each source arrives
 * newest-first already; this interleaves them and keeps a stable order for
 * equal times (platform first). Pure.
 */
export function mergeBellActivity(
  platform: readonly ActivityItem[],
  model: readonly NotificationEventItem[],
): BellEntry[] {
  const entries: BellEntry[] = [
    ...platform.map(item => ({ source: 'platform' as const, item })),
    ...model.map(item => ({ source: 'model' as const, item })),
  ]
  return entries.sort((a, b) =>
    b.item.createdAt.localeCompare(a.item.createdAt),
  )
}

/**
 * The newest `createdAt` across every list the bell shows, or undefined when
 * all are empty. Mark-read and Clear-all use ONE shared watermark, so it has
 * to be the newest across BOTH feeds: the model feed's newest alone would
 * leave a newer platform event unread (or uncleared) forever.
 */
export function newestCreatedAt(
  ...lists: ReadonlyArray<ReadonlyArray<{ createdAt: string }>>
): string | undefined {
  let newest: string | undefined
  for (const list of lists) {
    for (const { createdAt } of list) {
      if (newest === undefined || createdAt > newest) newest = createdAt
    }
  }
  return newest
}
