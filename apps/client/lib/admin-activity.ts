import type { ActivitySummary, UserWorkspace } from '@/types'

/** One figure in the Activity Log's one-line summary. */
export interface ActivitySegment {
  key: 'signedIn' | 'activeUsers' | 'workspaces' | 'actions'
  /** The figure as shown ("12"), or `null` while unknown. */
  value: string | null
  label: string
  /** `${value ?? '—'} ${label}`, what a plain-text reader sees. */
  text: string
}

/**
 * The header line, last 7 days: who signed in, who worked in a workspace, in
 * how many workspaces, and how much. `null` (not loaded, or failed) reads as
 * "—", never a guessed 0. Same shape as the admin dashboard's summary line.
 */
export function activitySummarySegments(
  summary: ActivitySummary | null,
): ActivitySegment[] {
  const seg = (
    key: ActivitySegment['key'],
    n: number | null,
    one: string,
    many: string,
  ): ActivitySegment => {
    const label = n === 1 ? one : many
    return {
      key,
      value: n === null ? null : String(n),
      label,
      text: `${n === null ? '—' : n} ${label}`,
    }
  }
  return [
    seg('signedIn', summary?.signedInUsers7d ?? null, 'signed in', 'signed in'),
    seg(
      'activeUsers',
      summary?.activeUsers7d ?? null,
      'active in workspaces',
      'active in workspaces',
    ),
    seg(
      'workspaces',
      summary?.activeWorkspaces7d ?? null,
      'workspace with activity',
      'workspaces with activity',
    ),
    seg('actions', summary?.actions7d ?? null, 'action', 'actions'),
  ]
}

/** The first `max` workspaces as chips; the rest behind "+N". Order kept:
 *  the server already puts the ones worked in first. */
export function splitWorkspaces(
  list: UserWorkspace[],
  max: number,
): { shown: UserWorkspace[]; hidden: UserWorkspace[] } {
  return { shown: list.slice(0, max), hidden: list.slice(max) }
}

export function workspaceRoleLabel(role: UserWorkspace['role']): string {
  switch (role) {
    case 'OWNER':
      return 'Owner'
    case 'STAFF':
      return 'Staff'
    case 'VIEWER':
      return 'Viewer'
    default:
      return 'Not a member'
  }
}
