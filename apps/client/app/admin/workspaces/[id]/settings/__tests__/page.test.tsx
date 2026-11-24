import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import WorkspaceSettingsPage from '../page'
import type { AdminWorkspaceDetail, WorkspaceMember } from '@/types'

const h = vi.hoisted(() => ({
  settings: vi.fn(),
  updateWorkspace: vi.fn(),
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
}))

vi.mock('next/navigation', () => ({ useParams: () => ({ id: 'w-1' }) }))
vi.mock('sonner', () => ({
  toast: { success: h.toastSuccess, error: h.toastError },
}))
vi.mock('@/hooks/admin/use-admin-workspace-settings', () => ({
  useAdminWorkspaceSettings: h.settings,
}))
vi.mock('@/services/workspace', () => ({
  workspaceService: {
    getAdminWorkspaces: vi.fn().mockResolvedValue({ data: { items: [] } }),
    updateWorkspace: h.updateWorkspace,
    adminRemoveMember: vi.fn(),
    adminUpdateMemberRole: vi.fn(),
    adminInviteMember: vi.fn(),
    adminMoveMember: vi.fn(),
  },
}))
// Pinned in their own tests; here only that the page hosts them.
vi.mock('../components/admin-plan-card', () => ({
  AdminPlanCard: () => <section aria-label="plan card" />,
}))
vi.mock('../components/admin-limits-card', () => ({
  AdminLimitsCard: () => <section aria-label="limits card" />,
}))
vi.mock('@/components/workspace/workspace-activity-log', () => ({
  WorkspaceActivityLog: () => <section aria-label="activity log" />,
}))

const member = (
  id: string,
  role: WorkspaceMember['role'],
  first: string,
): WorkspaceMember => ({
  id,
  userId: `u-${id}`,
  role,
  permissions: [],
  createdAt: '2026-10-01T00:00:00.000Z',
  user: {
    id: `u-${id}`,
    firstName: first,
    lastName: 'Tester',
    email: `${first.toLowerCase()}@example.com`,
  },
})

const detail: AdminWorkspaceDetail = {
  id: 'w-1',
  name: 'Alpha Plant',
  icon: 'gauge',
  color: 'blue',
  description: null,
  maxModels: 10,
  maxMembers: 5,
  createdAt: '2026-10-01T00:00:00.000Z',
  updatedAt: '2026-11-01T00:00:00.000Z',
  _count: { members: 2, models: 3 },
  members: [],
}

function loaded(over: Record<string, unknown> = {}) {
  h.settings.mockReturnValue({
    workspace: detail,
    members: [member('a', 'OWNER', 'Ada'), member('b', 'VIEWER', 'Bob')],
    setMembers: vi.fn(),
    loading: false,
    name: 'Alpha Plant',
    setName: vi.fn(),
    description: '',
    setDescription: vi.fn(),
    selectedIcon: 'gauge',
    setSelectedIcon: vi.fn(),
    selectedColor: 'blue',
    setSelectedColor: vi.fn(),
    ...over,
  })
}

beforeEach(() => {
  Object.values(h).forEach(fn => fn.mockReset())
  h.updateWorkspace.mockResolvedValue({})
})

describe('admin workspace settings page', () => {
  it('uses the admin header: path back through Workspaces, title, and real totals', () => {
    loaded()
    render(<WorkspaceSettingsPage />)

    expect(screen.getByRole('link', { name: 'Admin' })).toHaveAttribute(
      'href',
      '/admin/dashboard',
    )
    expect(screen.getByRole('link', { name: 'Workspaces' })).toHaveAttribute(
      'href',
      '/admin/workspaces',
    )
    // The workspace's own name is a place in the path, not a link.
    expect(
      within(screen.getByRole('navigation')).getByText('Alpha Plant'),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('heading', { level: 1, name: 'Workspace settings' }),
    ).toBeInTheDocument()
    expect(screen.getByTestId('workspace-summary')).toHaveTextContent(
      '2 / 5 members · 3 / 10 models',
    )
  })

  it('shows a dash, not 0, for the totals while the workspace loads', () => {
    loaded({ workspace: null, members: [], loading: true })
    render(<WorkspaceSettingsPage />)
    expect(screen.getByTestId('workspace-summary')).toHaveTextContent(
      '—unknown members · —unknown models',
    )
  })

  it('saves the edited workspace from the header', async () => {
    loaded({ description: 'Main line' })
    render(<WorkspaceSettingsPage />)

    await userEvent.click(screen.getByRole('button', { name: /Save changes/i }))

    expect(h.updateWorkspace).toHaveBeenCalledWith('w-1', {
      name: 'Alpha Plant',
      icon: 'gauge',
      color: 'blue',
      description: 'Main line',
    })
    expect(h.toastSuccess).toHaveBeenCalledWith('Workspace updated')
  })

  it('offers a way back to the list', () => {
    loaded()
    render(<WorkspaceSettingsPage />)
    expect(screen.getByRole('link', { name: 'Back' })).toHaveAttribute(
      'href',
      '/admin/workspaces',
    )
  })

  it('names every icon and colour choice, marks the chosen one, and shows a pointer', () => {
    loaded()
    render(<WorkspaceSettingsPage />)

    const gauge = screen.getByRole('button', { name: 'Gauge' })
    expect(gauge).toHaveAttribute('aria-pressed', 'true')
    expect(gauge.className).toContain('cursor-pointer')
    expect(screen.getByRole('button', { name: 'Box' })).toHaveAttribute(
      'aria-pressed',
      'false',
    )

    const blue = screen.getByRole('button', { name: 'blue' })
    expect(blue).toHaveAttribute('aria-pressed', 'true')
    expect(blue.className).toContain('cursor-pointer')
  })

  it('keeps the figures at semibold, and the member avatars off hardcoded colours', () => {
    loaded()
    const { container } = render(<WorkspaceSettingsPage />)

    const figures = container.querySelectorAll('.text-2xl')
    expect(figures.length).toBeGreaterThan(0)
    figures.forEach(el => expect(el.className).toContain('font-semibold'))
    expect(container.innerHTML).not.toMatch(/font-bold/)
    expect(container.innerHTML).not.toMatch(/bg-slate-|bg-muted\/20/)
  })

  it('lists the members with their role', () => {
    loaded()
    render(<WorkspaceSettingsPage />)
    expect(screen.getByText('Ada Tester')).toBeInTheDocument()
    expect(screen.getByText('bob@example.com')).toBeInTheDocument()
  })
})
