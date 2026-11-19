import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'
import { PlanPeriodCell } from '../plan-period-cell'
import { UsersSummaryHeader } from '../users-summary-header'
import { usersSummarySegments } from '@/lib/user-plan-period'
import type { AdminUserPlan } from '@/types'

const NOW = new Date('2026-11-19T00:00:00.000Z')
const day = (n: number) => new Date(NOW.getTime() + n * 86_400_000).toISOString()

const plan = (over: Partial<AdminUserPlan> = {}): AdminUserPlan => ({
  status: 'ACTIVE',
  startDate: day(-10),
  endDate: day(20),
  plan: { id: 'p', name: 'PRO' },
  ...over,
})

describe('PlanPeriodCell', () => {
  it('shows the plan, days left, and the period dates', () => {
    render(<PlanPeriodCell plan={plan()} now={NOW} />)
    expect(screen.getByText('PRO')).toBeInTheDocument()
    expect(screen.getByText('20 days left')).toBeInTheDocument()
    expect(screen.getByText(/9 Nov 2026/)).toBeInTheDocument()
    expect(screen.getByText(/9 Dec 2026/)).toBeInTheDocument()
  })

  it('says when an ended plan expired, and how long ago', () => {
    render(
      <PlanPeriodCell
        plan={plan({ status: 'EXPIRED', endDate: day(-3) })}
        now={NOW}
      />,
    )
    expect(screen.getByText('Expired 3 days ago')).toBeInTheDocument()
    expect(screen.getByText(/16 Nov 2026/)).toBeInTheDocument()
  })

  it('shows FREE as no expiry, with no dates or bar', () => {
    const { container } = render(
      <PlanPeriodCell plan={plan({ plan: { id: 'f', name: 'FREE' } })} now={NOW} />,
    )
    expect(screen.getByText('No expiry')).toBeInTheDocument()
    expect(container.querySelector('[role="presentation"]')).toBeNull()
    expect(screen.queryByText(/Nov 2026/)).toBeNull()
  })

  it('reads as no plan, not as empty space', () => {
    render(<PlanPeriodCell plan={undefined} now={NOW} />)
    expect(screen.getByText('No plan')).toBeInTheDocument()
  })

  it('fills the bar by how much of the period has passed', () => {
    const { container } = render(
      <PlanPeriodCell
        plan={plan({ startDate: day(-10), endDate: day(10) })}
        now={NOW}
      />,
    )
    const fill = container.querySelector('[role="presentation"] > div')
    expect(fill).toHaveStyle({ width: '50%' })
  })
})

describe('UsersSummaryHeader', () => {
  it('shows a dash before the totals load, and the figures after', () => {
    const { rerender } = render(
      <UsersSummaryHeader segments={usersSummarySegments(null)} />,
    )
    expect(screen.getByTestId('users-summary')).toHaveTextContent(
      '—unknown users · —unknown paid plans running',
    )
    rerender(
      <UsersSummaryHeader
        segments={usersSummarySegments({
          totalUsers: 40,
          paidRunning: 12,
          endingSoon: 3,
          expired: 2,
        })}
      />,
    )
    expect(screen.getByTestId('users-summary')).toHaveTextContent(
      '40 users · 12 paid plans running · 3 ending within 30 days · 2 expired',
    )
  })
})
