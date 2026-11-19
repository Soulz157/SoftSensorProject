import type {
  LogCategory,
  LogChange,
  WorkspaceLogEntry,
} from '@/services/workspace-log'

/**
 * Display rules for the workspace Activity log. The wording is the server's
 * (`sentence`); this only files, filters and unfolds.
 */

/** In the order the filter shows them. Mirrors the server's categories. */
export const LOG_CATEGORY_OPTIONS: { value: LogCategory; label: string }[] = [
  { value: 'MEMBERS', label: 'Members' },
  { value: 'SETTINGS', label: 'Settings' },
  { value: 'DATA', label: 'Data' },
  { value: 'MODELS', label: 'Models' },
  { value: 'CANVAS', label: 'Canvas' },
  { value: 'ALERTS', label: 'Alerts' },
]

export const LOG_CATEGORY_LABEL: Record<LogCategory, string> =
  Object.fromEntries(
    LOG_CATEGORY_OPTIONS.map(o => [o.value, o.label]),
  ) as Record<LogCategory, string>

/** Rows per page. */
export const LOG_PAGE_SIZE = 20

export function pageCount(total: number, limit: number = LOG_PAGE_SIZE) {
  return Math.max(1, Math.ceil(total / limit))
}

const ROLE_WORD: Record<string, string> = {
  OWNER: 'Owner',
  STAFF: 'Staff',
  VIEWER: 'Viewer',
}

/** A stored value as people read it: roles by name, empty as "none". */
function word(value: string | null | undefined): string {
  if (value === null || value === undefined || value === '') return 'none'
  return ROLE_WORD[value] ?? value
}

export interface DetailLine {
  label: string
  from?: string
  to?: string
  /** A plain note with no before / after. */
  text?: string
}

/**
 * What a row can unfold to: each changed field, before → after, plus the
 * role / version / note the sentence only summarises. Empty when the
 * sentence already says everything — such a row has nothing to expand.
 */
export function detailLines(entry: WorkspaceLogEntry): DetailLine[] {
  const d = entry.details
  const lines: DetailLine[] = []
  for (const c of d.changed ?? ([] as LogChange[])) {
    lines.push(
      c.from !== undefined || c.to !== undefined
        ? { label: c.field, from: word(c.from), to: word(c.to) }
        : { label: c.field, text: 'changed' },
    )
  }
  // Same role (only the grants moved): there is no before → after to show.
  if (
    entry.action === 'MEMBER_ROLE_CHANGED' &&
    (d.from || d.to) &&
    d.from !== d.to
  ) {
    lines.push({ label: 'role', from: word(d.from), to: word(d.to) })
  }
  if (entry.action === 'MEMBER_MOVED' && d.from && d.to) {
    lines.push({ label: 'workspace', from: word(d.from), to: word(d.to) })
  }
  if (d.version !== undefined && d.version !== null) {
    lines.push({ label: 'version', text: String(d.version) })
  }
  if (d.detail) lines.push({ label: 'note', text: d.detail })
  return lines
}

/** Whether the "Activity log" tab is worth offering: hidden only when we KNOW
 *  the caller is a Viewer (the server answers them 403). Anything uncertain —
 *  still loading, no member row, the creator, an admin — is not denied. */
export function isActivityLogDenied(input: {
  member: { role: string } | null
  membersLoading: boolean
  isWorkspaceCreator: boolean
  isAdmin: boolean
}): boolean {
  if (
    input.membersLoading ||
    input.isWorkspaceCreator ||
    input.isAdmin ||
    !input.member
  ) {
    return false
  }
  return input.member.role === 'VIEWER'
}
