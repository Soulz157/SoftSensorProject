import type { WorkspaceMember } from '@/types'

/**
 * Leave workspace: who may leave, and why not. Mirrors the backend
 * (workspace.authorized.service `removeMember`): the last Owner cannot leave,
 * and the primary owner (`Workspace.ownerId`) only when another member is an
 * Owner to hand the workspace to. Pure, so both buttons and their tests share
 * one rule.
 */
export function leaveBlockedReason(
  members: readonly WorkspaceMember[],
  self: WorkspaceMember | null,
  ownerId: string | null | undefined,
): string | null {
  if (!self) return 'You are not a member of this workspace.'
  const otherOwners = members.filter(
    m => m.role === 'OWNER' && m.id !== self.id,
  ).length
  const isPrimary = !!ownerId && ownerId === self.userId
  if ((self.role === 'OWNER' || isPrimary) && otherOwners === 0) {
    return 'You are the only Owner. Make another member an Owner first, or delete the workspace.'
  }
  return null
}
