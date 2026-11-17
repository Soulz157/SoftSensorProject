import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'

const h = vi.hoisted(() => ({ loading: true }))
vi.mock('@/hooks/alerts/use-alerts', () => ({
  useAlerts: () => ({ alerts: [], loading: h.loading }),
}))
vi.mock('@/hooks/workspace/use-workspaces', () => ({
  useWorkspaces: () => ({ workspaces: [] }),
}))
vi.mock('../global-daily-summary-panel', () => ({
  GlobalDailySummaryPanel: ({ date }: { date?: string }) => (
    <div data-testid="global-daily">{date ?? 'latest'}</div>
  ),
}))
vi.mock('../../loading', () => ({ default: () => <div>loading live</div> }))

import { AlertsPageContent } from '../alerts-page-content'

describe('Alerts page — Live | Daily summary', () => {
  it('?tab=daily shows the summary, without waiting on the live list', () => {
    h.loading = true
    render(<AlertsPageContent tab="daily" date="2026-11-17" />)
    expect(screen.getByTestId('global-daily').textContent).toBe('2026-11-17')
    expect(screen.queryByText('loading live')).toBeNull()
    expect(
      screen
        .getByRole('link', { name: 'Daily summary' })
        .getAttribute('aria-current'),
    ).toBe('page')
  })

  it('the live tab is the default, and still waits on its own data', () => {
    h.loading = true
    const { unmount } = render(<AlertsPageContent />)
    expect(screen.getByText('loading live')).toBeTruthy()
    unmount()
    h.loading = false
    render(<AlertsPageContent />)
    expect(screen.queryByTestId('global-daily')).toBeNull()
    expect(
      screen.getByRole('link', { name: 'Live' }).getAttribute('aria-current'),
    ).toBe('page')
    expect(
      screen.getByRole('link', { name: 'Daily summary' }).getAttribute('href'),
    ).toBe('/alerts?tab=daily')
  })
})
