import { describe, expect, it } from 'vitest'
import type { WorkspaceLogEntry } from '@/services/workspace-log'
import {
  LOG_CATEGORY_LABEL,
  LOG_CATEGORY_OPTIONS,
  detailLines,
  isActivityLogDenied,
  pageCount,
} from '../workspace-log'

const entry = (over: Partial<WorkspaceLogEntry> = {}): WorkspaceLogEntry => ({
  id: 'l1',
  action: 'UPDATED',
  category: 'SETTINGS',
  sentence: 'Ada changed the name',
  actor: { id: 'u1', name: 'Ada Lovelace' },
  details: {},
  createdAt: '2026-11-17T01:00:00.000Z',
  ...over,
})

describe('detailLines', () => {
  it('unfolds each changed field, before to after', () => {
    expect(
      detailLines(
        entry({
          details: {
            changed: [
              { field: 'name', from: 'Olefins', to: 'Olefins Unit' },
              { field: 'icon' },
            ],
          },
        }),
      ),
    ).toEqual([
      { label: 'name', from: 'Olefins', to: 'Olefins Unit' },
      { label: 'icon', text: 'changed' },
    ])
  })

  it('a role change shows both roles by name', () => {
    expect(
      detailLines(
        entry({
          action: 'MEMBER_ROLE_CHANGED',
          details: { target: 'Bob', from: 'VIEWER', to: 'STAFF' },
        }),
      ),
    ).toEqual([{ label: 'role', from: 'Viewer', to: 'Staff' }])
  })

  it('a change of grants alone (same role) has no before → after to unfold', () => {
    expect(
      detailLines(
        entry({
          action: 'MEMBER_ROLE_CHANGED',
          details: { target: 'Bob', from: 'VIEWER', to: 'VIEWER' },
        }),
      ),
    ).toEqual([])
  })

  it('a move shows the two workspaces; a version and a note are plain lines', () => {
    expect(
      detailLines(
        entry({
          action: 'MEMBER_MOVED',
          details: { target: 'Bob', from: 'MOC', to: 'ROC' },
        }),
      ),
    ).toEqual([{ label: 'workspace', from: 'MOC', to: 'ROC' }])
    expect(
      detailLines(
        entry({
          action: 'VERSION_PROMOTED',
          details: { subject: 'M', version: 3, detail: '(override: r2)' },
        }),
      ),
    ).toEqual([
      { label: 'version', text: '3' },
      { label: 'note', text: '(override: r2)' },
    ])
  })

  it('a clearing change reads "none", never null', () => {
    expect(
      detailLines(
        entry({
          details: {
            changed: [{ field: 'description', from: 'old', to: null }],
          },
        }),
      ),
    ).toEqual([{ label: 'description', from: 'old', to: 'none' }])
  })

  it('a row whose sentence already says everything has nothing to expand', () => {
    expect(
      detailLines(
        entry({ action: 'DATASET_DELETED', details: { subject: 'D' } }),
      ),
    ).toEqual([])
  })
})

describe('pageCount', () => {
  it('rounds up, and is at least one page', () => {
    expect(pageCount(0)).toBe(1)
    expect(pageCount(20)).toBe(1)
    expect(pageCount(21)).toBe(2)
    expect(pageCount(45, 10)).toBe(5)
  })
})

describe('categories', () => {
  it('has a label for every option, in the order shown', () => {
    expect(LOG_CATEGORY_OPTIONS.map(o => o.value)).toEqual([
      'MEMBERS',
      'SETTINGS',
      'DATA',
      'MODELS',
      'CANVAS',
      'ALERTS',
    ])
    for (const o of LOG_CATEGORY_OPTIONS) {
      expect(LOG_CATEGORY_LABEL[o.value]).toBe(o.label)
    }
  })
})

describe('isActivityLogDenied', () => {
  const base = {
    member: { role: 'VIEWER' },
    membersLoading: false,
    isWorkspaceCreator: false,
    isAdmin: false,
  }

  it('denied only when we KNOW the caller is a Viewer', () => {
    expect(isActivityLogDenied(base)).toBe(true)
    expect(isActivityLogDenied({ ...base, member: { role: 'STAFF' } })).toBe(
      false,
    )
    expect(isActivityLogDenied({ ...base, member: { role: 'OWNER' } })).toBe(
      false,
    )
  })

  it('anything uncertain is not denied: loading, no member row, the creator, an admin', () => {
    expect(isActivityLogDenied({ ...base, membersLoading: true })).toBe(false)
    expect(isActivityLogDenied({ ...base, member: null })).toBe(false)
    expect(isActivityLogDenied({ ...base, isWorkspaceCreator: true })).toBe(
      false,
    )
    expect(isActivityLogDenied({ ...base, isAdmin: true })).toBe(false)
  })
})
