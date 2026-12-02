import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import { WorkspaceTable } from '../workspace-table'
import type { AdminWorkspace } from '@/types'

const h = vi.hoisted(() => ({ useAdminWorkspaces: vi.fn() }))
vi.mock('@/hooks/admin/use-admin-workspaces', () => ({
  useAdminWorkspaces: h.useAdminWorkspaces,
}))

const ws = (over: Partial<AdminWorkspace> = {}): AdminWorkspace => ({
  id: 'w-1',
  name: 'Alpha Plant',
  color: 'blue',
  icon: 'gauge',
  createdAt: '2026-10-01T00:00:00.000Z',
  updatedAt: '2026-11-01T00:00:00.000Z',
  owner: {
    id: 'u-1',
    firstName: 'Ada',
    lastName: 'Admin',
    email: 'ada@example.com',
  },
  _count: { models: 3 },
  modelsCount: 3,
  plantsCount: 2,
  datasetsCount: 5,
  nodeCount: 8,
  alarmCount: 0,
  warningCount: 0,
  offlineCount: 0,
  status: 'normal',
  ...over,
})

function answer(items: AdminWorkspace[], over: Record<string, unknown> = {}) {
  h.useAdminWorkspaces.mockReturnValue({
    data: { items, total: items.length, page: 1, limit: 10 },
    loading: false,
    isFetching: false,
    error: null,
    refetch: vi.fn(),
    ...over,
  })
}

beforeEach(() => h.useAdminWorkspaces.mockReset())

describe('WorkspaceTable', () => {
  it('shows each workspace with its owner and the counts the dashboard shows', () => {
    answer([ws()])
    render(<WorkspaceTable search="" />)

    const row = screen.getByRole('row', { name: /Alpha Plant/ })
    expect(within(row).getByText('Alpha Plant')).toBeInTheDocument()
    expect(within(row).getByText('Ada Admin')).toBeInTheDocument()
    expect(within(row).getByText('ada@example.com')).toBeInTheDocument()
    expect(within(row).getByText('3 models')).toBeInTheDocument()
    expect(within(row).getByText('2 plants')).toBeInTheDocument()
    expect(within(row).getByText('5 datasets')).toBeInTheDocument()
  })

  it('labels the status as EQUIPMENT status, and flags a workspace that needs attention', () => {
    answer([
      ws({ id: 'a', name: 'Calm', status: 'normal' }),
      ws({
        id: 'b',
        name: 'Loud',
        status: 'alarm',
        alarmCount: 2,
        warningCount: 1,
      }),
    ])
    render(<WorkspaceTable search="" />)

    expect(
      screen.getByRole('columnheader', { name: 'Equipment' }),
    ).toBeInTheDocument()
    expect(
      within(screen.getByRole('row', { name: /Calm/ })).getByText('Normal'),
    ).toBeInTheDocument()
    const loud = screen.getByRole('row', { name: /Loud/ })
    expect(within(loud).getByText('Abnormal')).toBeInTheDocument()
    expect(loud).toHaveTextContent('2 in alarm')
  })

  it('says "No equipment" instead of a green Normal when nothing is monitored', () => {
    answer([ws({ nodeCount: 0, status: 'normal' })])
    render(<WorkspaceTable search="" />)
    const row = screen.getByRole('row', { name: /Alpha Plant/ })
    expect(within(row).getByText('No equipment')).toBeInTheDocument()
    expect(within(row).queryByText('Normal')).toBeNull()
  })

  it('reads a count the server did not send as unknown, never as 0', () => {
    answer([
      ws({
        modelsCount: undefined,
        plantsCount: undefined,
        datasetsCount: undefined,
        status: undefined,
      }),
    ])
    render(<WorkspaceTable search="" />)
    const row = screen.getByRole('row', { name: /Alpha Plant/ })
    expect(within(row).getByText('models unknown')).toBeInTheDocument()
    expect(within(row).getByText('plants unknown')).toBeInTheDocument()
    expect(within(row).getByText('datasets unknown')).toBeInTheDocument()
    expect(row).not.toHaveTextContent('0 models')
  })

  it('links to the workspace settings from a named, pointer-cursor control', () => {
    answer([ws()])
    render(<WorkspaceTable search="" />)
    const link = screen.getByRole('link', {
      name: 'Settings for Alpha Plant',
    })
    expect(link).toHaveAttribute('href', '/admin/workspaces/w-1/settings')
    expect(link.className).toContain('cursor-pointer')
  })

  it('says so when nothing matches, and while loading shows placeholders not the empty text', () => {
    answer([])
    const { unmount } = render(<WorkspaceTable search="zzz" />)
    expect(screen.getByText('No workspaces found.')).toBeInTheDocument()
    unmount()

    h.useAdminWorkspaces.mockReturnValue({
      data: null,
      loading: true,
      isFetching: true,
      error: null,
      refetch: vi.fn(),
    })
    render(<WorkspaceTable search="" />)
    expect(screen.queryByText('No workspaces found.')).toBeNull()
  })

  it('shows the page position', () => {
    h.useAdminWorkspaces.mockReturnValue({
      data: { items: [ws()], total: 23, page: 1, limit: 10 },
      loading: false,
      isFetching: false,
      error: null,
      refetch: vi.fn(),
    })
    render(<WorkspaceTable search="" />)
    expect(screen.getByText(/Page 1 of 3/)).toBeInTheDocument()
  })
})
