import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'
import { AdminPageHeader } from '../admin-page-header'

const base = {
  crumb: 'Users',
  title: 'User management',
  description: 'Change roles and see each plan.',
  summaryTestId: 'users-summary',
}

describe('AdminPageHeader', () => {
  it('shows the path back to the admin dashboard, the page, title and description', () => {
    render(<AdminPageHeader {...base} segments={[]} />)
    expect(screen.getByRole('link', { name: 'Admin' })).toHaveAttribute(
      'href',
      '/admin/dashboard',
    )
    expect(
      screen.getByText('Users', { selector: '[aria-current]' }),
    ).toBeTruthy()
    expect(
      screen.getByRole('heading', { level: 1, name: 'User management' }),
    ).toBeInTheDocument()
    expect(
      screen.getByText('Change roles and see each plan.'),
    ).toBeInTheDocument()
  })

  it('shows real figures, and a dash (read as "unknown") for ones not loaded', () => {
    render(
      <AdminPageHeader
        {...base}
        segments={[
          { key: 'a', value: '40', label: 'users' },
          { key: 'b', value: null, label: 'paid plans running' },
        ]}
      />,
    )
    expect(screen.getByTestId('users-summary')).toHaveTextContent(
      '40 users · —unknown paid plans running',
    )
  })

  it('draws attention only to the figure that says it needs it', () => {
    render(
      <AdminPageHeader
        {...base}
        segments={[
          { key: 'a', value: '12', label: 'workspaces' },
          { key: 'b', value: '2', label: 'need attention', attention: true },
        ]}
      />,
    )
    const flagged = screen.getByText(/need attention/).parentElement
    const plain = screen.getByText(/workspaces/).parentElement
    expect(flagged?.className).toContain('text-')
    expect(flagged?.className).not.toBe(plain?.className)
  })

  it('puts middle steps between Admin and the page: a link, and a plain label', () => {
    render(
      <AdminPageHeader
        {...base}
        crumb="Settings"
        trail={[
          { label: 'Workspaces', href: '/admin/workspaces' },
          { label: 'Alpha Plant' },
        ]}
        segments={[]}
      />,
    )
    expect(screen.getByRole('link', { name: 'Workspaces' })).toHaveAttribute(
      'href',
      '/admin/workspaces',
    )
    // A step with no href is a label, not a dead link.
    expect(screen.getByText('Alpha Plant')).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Alpha Plant' })).toBeNull()
    expect(screen.getByText('Settings', { selector: '[aria-current]' })).toBeTruthy()
  })

  it('omits the summary line when there are no figures', () => {
    render(<AdminPageHeader {...base} segments={[]} />)
    expect(screen.queryByTestId('users-summary')).toBeNull()
  })

  it('puts an action (e.g. Create) beside the title when given one', () => {
    render(
      <AdminPageHeader
        {...base}
        segments={[]}
        action={<button type="button">Create workspace</button>}
      />,
    )
    expect(
      screen.getByRole('button', { name: 'Create workspace' }),
    ).toBeInTheDocument()
  })
})
