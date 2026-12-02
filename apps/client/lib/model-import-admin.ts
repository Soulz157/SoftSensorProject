import type { AdminSummarySegment } from '@/components/admin/admin-page-header'
import type { UploadedModelRow } from '@/services/model-import-admin'

/**
 * MODEL-IMPORT-005. Pure helpers for the admin page that decides which uploaded
 * model files may run.
 */

/** First characters of a SHA-256, enough to compare by eye against a source. */
export function shortChecksum(checksum: string): string {
  return checksum.slice(0, 12)
}

export type DecisionState = 'approved' | 'waiting' | 'not-checked'

/**
 * Where a file stands. `waiting` is the one an administrator acts on: the file
 * passed the sandbox check and no one has decided yet. A file that has not
 * passed the check (still uploaded, being checked, or refused) is not a
 * decision to make, and the server will not approve it.
 */
export function decisionState(row: UploadedModelRow): DecisionState {
  if (row.approvedAt) return 'approved'
  return row.status === 'VALID' ? 'waiting' : 'not-checked'
}

/** The one-line totals under the page title, from the rows loaded. */
export function approvalSegments(
  rows: UploadedModelRow[] | null,
): AdminSummarySegment[] {
  if (rows === null) {
    return [
      { key: 'waiting', value: null, label: 'waiting for a decision' },
      { key: 'approved', value: null, label: 'approved' },
    ]
  }
  const waiting = rows.filter(r => decisionState(r) === 'waiting').length
  const approved = rows.filter(r => decisionState(r) === 'approved').length
  return [
    {
      key: 'waiting',
      value: String(waiting),
      label: 'waiting for a decision',
      attention: waiting > 0,
    },
    { key: 'approved', value: String(approved), label: 'approved' },
  ]
}

/** What the sandbox check recorded: the refusal reason, else `modelClass` and
 *  `rowsScored`. Null when it recorded nothing. */
export function checkSummary(validation: unknown): string | null {
  if (typeof validation !== 'object' || validation === null) return null
  const v = validation as Record<string, unknown>
  // A refused file carries the reason the check gave, which is what matters.
  if (typeof v.reason === 'string' && v.reason) return v.reason
  const parts: string[] = []
  if (typeof v.modelClass === 'string') parts.push(v.modelClass)
  if (typeof v.rowsScored === 'number') {
    parts.push(`${v.rowsScored.toLocaleString()} rows scored`)
  }
  return parts.length ? parts.join(' · ') : null
}
