import { readTagBlock } from '@/lib/notification-tags'
import {
  notificationEventDetail,
  notificationToastTitle,
} from '@/lib/notification-toast'
import { format } from 'date-fns'
import { formatHealthReason } from '@/lib/health-status-style'
import type { NotificationEventItem } from '@/types'

/**
 * MODEL-SERVE-039. What one bell row says, in the words the e-mail and
 * Teams alert used. The server sends the alert's own title, detail, reason
 * and timestamp (`NotificationEventItem.title` …); an event without them (an
 * older payload, an older server) falls back to the model name and the
 * shared `notificationEventDetail`, so a row is never blank. Pure — no
 * React, no clock — so every fallback is table-testable.
 */

const MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
]

/** "22 Oct 2026 01:29 UTC" — the format `buildNotificationMessage` writes
 *  (apps/backend/src/lib/notification-message.ts `formatTimestamp`). An
 *  unparseable value is returned as it came rather than as "NaN". */
export function formatUtcTimestamp(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  const hh = String(d.getUTCHours()).padStart(2, '0')
  const mm = String(d.getUTCMinutes()).padStart(2, '0')
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()} ${hh}:${mm} UTC`
}

/** The plain headline, e.g. "Lab Quality-1 Soft Sensor couldn't start". */
export function rowTitle(item: NotificationEventItem): string {
  return item.headline ?? item.title ?? notificationToastTitle(item)
}

const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)

/** A monitoring event carries a status reading; a discrete one (start,
 *  promote, retrain…) does not. */
function isStatusChange(item: NotificationEventItem): boolean {
  return item.toStatus !== null
}

/**
 * The "why" line under the headline. A status change says its cause
 * ("Input outside training range"), or what it came from ("Was alert")
 * when there is no cause — never the raw "alert -> normal" arrow. A
 * discrete event keeps the alert's own detail line.
 */
export function rowSummary(item: NotificationEventItem): string {
  if (isStatusChange(item)) {
    const cause = formatHealthReason(item.reason)
    if (cause) return cause
    if (item.fromStatus && item.fromStatus !== item.toStatus) {
      return `Was ${item.fromStatus}`
    }
  }
  return item.detailText ?? notificationEventDetail(item)
}

export interface RowField {
  label: string
  value: string
  /** A tag list the field carried (Reason / Frozen), one entry per tag: drawn
   *  as chips under `value` instead of a comma sentence. */
  tags?: string[]
  /** What follows the tag list, if anything. */
  note?: string | null
}

/** A Reason / Frozen field: the sentence, and its tag list when it has one. */
function textField(label: string, text: string): RowField {
  const block = readTagBlock(text)
  return block && block.tags.length > 0
    ? { label, value: block.lead, tags: block.tags, note: block.tail }
    : { label, value: text }
}

/** The label/value lines shown when a row is expanded, in the alert's
 *  order. A line the event does not carry is left out, not shown empty. */
export function rowFields(item: NotificationEventItem): RowField[] {
  const fields: RowField[] = []
  if (item.workspaceName) {
    fields.push({ label: 'Workspace', value: item.workspaceName })
  }
  if (isStatusChange(item) && item.toStatus) {
    const now = capitalize(item.toStatus)
    fields.push({
      label: 'Status',
      value: item.fromStatus ? `${capitalize(item.fromStatus)} → ${now}` : now,
    })
    const cause = formatHealthReason(item.reason)
    if (cause) fields.push({ label: 'Cause', value: cause })
  } else {
    fields.push({
      label: 'Detail',
      value: item.detailText ?? notificationEventDetail(item),
    })
  }
  if (item.reasonText) fields.push(textField('Reason', item.reasonText))
  if (item.frozenText) fields.push(textField('Frozen', item.frozenText))
  return fields
}

/** When it happened, as the alert printed it. */
export function rowTimestamp(item: NotificationEventItem): string {
  return item.alertTimestamp ?? formatUtcTimestamp(item.createdAt)
}

/** MODEL-HEALTH-V2. The bell row's label for a problem someone already owns
 *  or silenced. */
export function handledLabel(
  handled: NonNullable<NotificationEventItem['handled']>,
): string {
  const until = handled.until
    ? format(new Date(handled.until), 'd MMM HH:mm')
    : null
  if (handled.kind === 'maintenance') {
    return until ? `Plant maintenance until ${until}` : 'Plant maintenance'
  }
  if (handled.kind === 'shelved') {
    return until ? `Shelved until ${until}` : 'Shelved'
  }
  return handled.by ? `Acknowledged by ${handled.by}` : 'Acknowledged'
}
