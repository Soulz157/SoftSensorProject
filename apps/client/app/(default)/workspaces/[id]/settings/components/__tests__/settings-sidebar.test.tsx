import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'

vi.mock('next-auth/react', () => ({
  useSession: () => ({ data: { user: { id: 'u1', role: 'USER' } } }),
}))
vi.mock('@/hooks/workspace/use-workspaces', () => ({
  useWorkspaces: () => ({
    workspaces: [{ id: 'ws1', name: 'Olefins', ownerId: 'someone' }],
    refetch: vi.fn(),
  }),
}))
vi.mock('@/hooks/workspace/use-delete-workspace', () => ({
  useDeleteWorkspace: () => ({ deleteWorkspace: vi.fn(), isDeleting: false }),
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

import { SettingsSidebar } from '../settings-sidebar'

describe('SettingsSidebar — Activity log tab', () => {
  const render_ = (props: { showActivityLog?: boolean } = {}) => {
    const onTabChange = vi.fn()
    render(
      <SettingsSidebar
        activeTab="info"
        onTabChange={onTabChange}
        workspaceId="ws1"
        {...props}
      />,
    )
    return onTabChange
  }

  it('offers the Activity log by default and switches to it', () => {
    const onTabChange = render_()
    fireEvent.click(screen.getByRole('button', { name: /activity log/i }))
    expect(onTabChange).toHaveBeenCalledWith('activity')
  })

  it('is not offered to a Viewer (who would only get a 403)', () => {
    render_({ showActivityLog: false })
    expect(screen.queryByRole('button', { name: /activity log/i })).toBeNull()
    // The other tabs are untouched.
    expect(screen.getByRole('button', { name: /general info/i })).toBeTruthy()
    expect(screen.getByRole('button', { name: /members/i })).toBeTruthy()
  })
})
