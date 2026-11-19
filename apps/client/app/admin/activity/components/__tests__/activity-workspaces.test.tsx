import { describe, it, expect, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { UserWorkspacesCell } from '../user-workspaces-cell'
import { WorkspaceActivityCard } from '../workspace-activity-card'
import { ActivitySummaryHeader } from '../activity-summary-header'
import { activitySummarySegments } from '@/lib/admin-activity'
import type { ActivitySummary, UserWorkspace } from '@/types'

const ws = (over: Partial<UserWorkspace>): UserWorkspace => ({
  id: 'w',
  name: 'W',
  icon: 'gauge',
  color: 'blue',
  role: 'VIEWER',
  actions7d: 0,
  lastActionAt: null,
  ...over,
})

describe('UserWorkspacesCell', () => {
  it('shows each workspace with its role, and actions only where the user worked', () => {
    render(
      <UserWorkspacesCell
        workspaces={[
          ws({ id: 'a', name: 'Alpha', role: 'OWNER', actions7d: 12 }),
          ws({ id: 'b', name: 'Bravo', role: 'VIEWER' }),
          ws({ id: 'x', name: 'Xray', role: null, actions7d: 1 }),
        ]}
      />,
    )
    const items = screen.getAllByRole('listitem')
    expect(items).toHaveLength(3)
    expect(items[0]).toHaveTextContent('AlphaOwner12 actions')
    expect(items[1]).toHaveTextContent('BravoViewer')
    expect(items[1]).not.toHaveTextContent('action')
    expect(items[2]).toHaveTextContent('XrayNot a member1 action')
  })

  it('puts workspaces past three behind +N', async () => {
    render(
      <UserWorkspacesCell
        workspaces={['a', 'b', 'c', 'd', 'e'].map(id =>
          ws({ id, name: `WS-${id}` }),
        )}
      />,
    )
    expect(screen.queryByText('WS-d')).toBeNull()
    await userEvent.click(
      screen.getByRole('button', { name: 'Show 2 more workspaces' }),
    )
    expect(await screen.findByText('WS-d')).toBeInTheDocument()
    expect(screen.getByText('WS-e')).toBeInTheDocument()
  })

  it('reads as no workspace, not as empty space', () => {
    render(<UserWorkspacesCell workspaces={[]} />)
    expect(screen.getByText('No workspace')).toBeInTheDocument()
  })
})

const SUMMARY: ActivitySummary = {
  signedInUsers7d: 5,
  logins7d: 20,
  activeUsers7d: 3,
  activeWorkspaces7d: 2,
  actions7d: 14,
  workspaces: [
    {
      id: 'w-b',
      name: 'Bravo',
      icon: 'gauge',
      color: 'blue',
      activeUsers: 1,
      actions7d: 10,
      lastActionAt: new Date().toISOString(),
    },
    {
      id: 'w-a',
      name: 'Alpha',
      icon: 'gauge',
      color: 'rose',
      activeUsers: 2,
      actions7d: 4,
      lastActionAt: null,
    },
  ],
}

describe('WorkspaceActivityCard', () => {
  it('lists the busiest workspaces with people and actions, in the given order', () => {
    render(
      <WorkspaceActivityCard summary={SUMMARY} error={null} onRetry={vi.fn()} />,
    )
    const rows = screen.getAllByRole('row').slice(1)
    expect(within(rows[0]!).getByText('Bravo')).toBeInTheDocument()
    expect(rows[0]).toHaveTextContent('110')
    expect(within(rows[1]!).getByText('Alpha')).toBeInTheDocument()
    expect(rows[1]).toHaveTextContent('24—')
  })

  it('says so when nobody worked in a workspace', () => {
    render(
      <WorkspaceActivityCard
        summary={{ ...SUMMARY, workspaces: [] }}
        error={null}
        onRetry={vi.fn()}
      />,
    )
    expect(
      screen.getByText('No workspace activity in the last 7 days.'),
    ).toBeInTheDocument()
  })

  it('shows the error with a retry, not an empty table', async () => {
    const onRetry = vi.fn()
    render(
      <WorkspaceActivityCard
        summary={null}
        error="Couldn't load workspace activity."
        onRetry={onRetry}
      />,
    )
    expect(screen.getByRole('alert')).toHaveTextContent(
      "Couldn't load workspace activity.",
    )
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(onRetry).toHaveBeenCalledTimes(1)
  })
})

describe('ActivitySummaryHeader', () => {
  it('shows real 7-day figures once loaded, and a dash before', () => {
    const { rerender } = render(
      <ActivitySummaryHeader segments={activitySummarySegments(null)} />,
    )
    expect(screen.getByTestId('activity-summary')).toHaveTextContent(
      // The dash is for the eye; a screen reader hears "unknown".
      '—unknown signed in · —unknown active in workspaces',
    )
    rerender(
      <ActivitySummaryHeader segments={activitySummarySegments(SUMMARY)} />,
    )
    expect(screen.getByTestId('activity-summary')).toHaveTextContent(
      '5 signed in · 3 active in workspaces · 2 workspaces with activity · 14 actions',
    )
  })
})
