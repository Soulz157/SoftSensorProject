import { describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { AdminNavbar } from '../navbar'

vi.mock('next-auth/react', () => ({
  useSession: () => ({
    status: 'authenticated',
    data: {
      user: {
        firstName: 'Ada',
        lastName: 'Admin',
        email: 'ada@example.com',
        role: 'ADMIN',
      },
    },
  }),
  signOut: vi.fn(),
}))

// The real bell is pinned in navbar-notification.test.tsx. What matters here is
// that the admin bar renders THAT component, not a lookalike with no handler.
vi.mock('@/components/layout/navbar/components/navbar-notification', () => ({
  NavbarNotifications: () => (
    <button type="button" aria-label="Notifications">
      bell
    </button>
  ),
}))

describe('AdminNavbar', () => {
  it('shows the same notification bell the rest of the app uses', () => {
    render(<AdminNavbar onMenuClick={vi.fn()} />)
    expect(
      screen.getByRole('button', { name: 'Notifications' }),
    ).toBeInTheDocument()
  })

  it('has no second, inert bell beside it', () => {
    const { container } = render(<AdminNavbar onMenuClick={vi.fn()} />)
    // lucide draws the bell as `svg.lucide-bell`; the stub has no icon, so any
    // bell icon left in the bar is a dead button of its own.
    expect(container.querySelectorAll('svg.lucide-bell')).toHaveLength(0)
  })

  it('still opens the account menu', async () => {
    render(<AdminNavbar onMenuClick={vi.fn()} />)
    await userEvent.click(screen.getByRole('button', { name: /AA/ }))
    expect(await screen.findByText('ada@example.com')).toBeInTheDocument()
    expect(screen.getByText('Log out')).toBeInTheDocument()
  })
})
