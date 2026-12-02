import { describe, it, expect } from 'vitest'
import {
  activitySummarySegments,
  splitWorkspaces,
  workspaceRoleLabel,
} from '@/lib/admin-activity'
import type { UserWorkspace } from '@/types'

const w = (over: Partial<UserWorkspace>): UserWorkspace => ({
  id: 'w',
  name: 'W',
  icon: 'gauge',
  color: 'blue',
  role: 'VIEWER',
  actions7d: 0,
  lastActionAt: null,
  ...over,
})

describe('activitySummarySegments', () => {
  it('shows a dash, never a guessed 0, until the summary has loaded', () => {
    const segs = activitySummarySegments(null)
    expect(segs.map(s => s.text)).toEqual([
      '— signed in',
      '— active in workspaces',
      '— workspaces with activity',
      '— actions',
    ])
    expect(segs.every(s => s.value === null)).toBe(true)
  })

  it('counts with singular and plural labels', () => {
    const segs = activitySummarySegments({
      signedInUsers7d: 12,
      logins7d: 40,
      activeUsers7d: 1,
      activeWorkspaces7d: 1,
      actions7d: 1,
      workspaces: [],
    })
    expect(segs.map(s => s.text)).toEqual([
      '12 signed in',
      '1 active in workspaces',
      '1 workspace with activity',
      '1 action',
    ])
  })
})

describe('splitWorkspaces', () => {
  it('keeps the order it was given and shows at most `max`', () => {
    const list = ['a', 'b', 'c', 'd', 'e'].map(id => w({ id, name: id }))
    const { shown, hidden } = splitWorkspaces(list, 3)
    expect(shown.map(x => x.id)).toEqual(['a', 'b', 'c'])
    expect(hidden.map(x => x.id)).toEqual(['d', 'e'])
  })

  it('hides nothing when everything fits', () => {
    const { shown, hidden } = splitWorkspaces([w({})], 3)
    expect(shown).toHaveLength(1)
    expect(hidden).toEqual([])
  })
})

describe('workspaceRoleLabel', () => {
  it('names each role, and work without membership', () => {
    expect(workspaceRoleLabel('OWNER')).toBe('Owner')
    expect(workspaceRoleLabel('STAFF')).toBe('Staff')
    expect(workspaceRoleLabel('VIEWER')).toBe('Viewer')
    expect(workspaceRoleLabel(null)).toBe('Not a member')
  })
})
