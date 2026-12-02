import { describe, expect, it } from 'vitest'
import { leaveBlockedReason } from '../workspace-leave'
import type { WorkspaceMember } from '@/types'

const m = (id: string, userId: string, role: WorkspaceMember['role']) =>
  ({
    id,
    userId,
    role,
    permissions: [],
    createdAt: '',
    user: { id: userId },
  }) as unknown as WorkspaceMember

describe('leaveBlockedReason', () => {
  const owner = m('m1', 'u1', 'OWNER')
  const staff = m('m2', 'u2', 'STAFF')

  it('lets Staff and Viewers leave', () => {
    expect(leaveBlockedReason([owner, staff], staff, 'u1')).toBeNull()
  })

  it('stops the only Owner', () => {
    expect(leaveBlockedReason([owner, staff], owner, 'u1')).toContain(
      'only Owner',
    )
  })

  it('lets an Owner leave when another Owner remains', () => {
    const second = m('m3', 'u3', 'OWNER')
    expect(leaveBlockedReason([owner, staff, second], owner, 'u1')).toBeNull()
  })

  it('stops the primary owner even without the OWNER role when no Owner remains', () => {
    const primary = m('m4', 'u4', 'STAFF')
    expect(leaveBlockedReason([primary, staff], primary, 'u4')).toContain(
      'only Owner',
    )
  })

  it('has nothing to leave without a membership', () => {
    expect(leaveBlockedReason([owner], null, 'u1')).toContain('not a member')
  })
})
