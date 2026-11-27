import { describe, expect, it, vi, beforeEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { LeaveWorkspaceButton } from '../leave-workspace-button'

const push = vi.fn()
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push, refresh: vi.fn() }),
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
const removeMember = vi.fn().mockResolvedValue({})
vi.mock('@/services/workspace', () => ({
  workspaceService: { removeMember: (...a: unknown[]) => removeMember(...a) },
}))

beforeEach(() => vi.clearAllMocks())

describe('LeaveWorkspaceButton', () => {
  it('asks first, then removes your own membership and goes to the workspace list', async () => {
    render(
      <LeaveWorkspaceButton
        workspaceId="ws-1"
        workspaceName="Olefins"
        memberId="m-2"
        blockedReason={null}
      />,
    )
    await userEvent.click(
      screen.getByRole('button', { name: /Leave workspace/ }),
    )
    expect(screen.getByRole('alertdialog')).toHaveTextContent('Olefins')
    expect(removeMember).not.toHaveBeenCalled()
    await userEvent.click(screen.getByRole('button', { name: 'Leave' }))
    expect(removeMember).toHaveBeenCalledWith('ws-1', 'm-2')
    expect(push).toHaveBeenCalledWith('/workspaces')
  })

  it('is disabled, with the reason, when leaving is not allowed', () => {
    render(
      <LeaveWorkspaceButton
        workspaceId="ws-1"
        workspaceName="Olefins"
        memberId="m-1"
        blockedReason="You are the only Owner."
      />,
    )
    const button = screen.getByRole('button', { name: /Leave workspace/ })
    expect(button).toBeDisabled()
    expect(button).toHaveAttribute('title', 'You are the only Owner.')
  })
})
