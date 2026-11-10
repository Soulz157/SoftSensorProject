import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import PlansPage from '../plans'
import { STATIC_PLANS } from '@/constants/plans'

vi.mock('@/services/plan', () => ({
  planService: {
    listPlans: vi.fn(),
    mySubscription: vi.fn(),
    downgrade: vi.fn(),
  },
}))
vi.mock('@/services/user-notification', () => ({
  userNotificationService: {
    getPreferences: vi.fn(),
    updatePreferences: vi.fn(),
  },
}))
const toastError = vi.fn()
vi.mock('sonner', () => ({
  toast: { error: (...a: unknown[]) => toastError(...a), success: vi.fn() },
}))

const NOW = new Date('2026-11-10T00:00:00.000Z')

function subscription(over: {
  plan?: string
  status?: string
  endDate?: string
}) {
  return {
    data: {
      id: 'sub-1',
      status: over.status ?? 'ACTIVE',
      startDate: '2026-10-10T00:00:00.000Z',
      endDate: over.endDate ?? '2026-11-14T00:00:00.000Z',
      plan: { name: over.plan ?? 'PRO' },
    },
  } as never
}

async function setup(sub: ReturnType<typeof subscription>, optIn = true) {
  const { planService } = await import('@/services/plan')
  const { userNotificationService } =
    await import('@/services/user-notification')
  vi.mocked(planService.listPlans).mockResolvedValue({
    data: STATIC_PLANS,
  } as never)
  vi.mocked(planService.mySubscription).mockResolvedValue(sub)
  vi.mocked(userNotificationService.getPreferences).mockResolvedValue({
    data: { subscriptionEmailOptIn: optIn },
  })
  vi.mocked(userNotificationService.updatePreferences).mockResolvedValue({
    data: { subscriptionEmailOptIn: !optIn },
  })
  return userNotificationService
}

describe('PlansPage — plan ending soon', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(NOW)
    toastError.mockClear()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('warns within 7 days of the end, with the date and what happens next', async () => {
    await setup(subscription({ endDate: '2026-11-14T00:00:00.000Z' }))
    render(<PlansPage />)
    const banner = await screen.findByText(/Your PRO plan ends in 4 days/)
    expect(banner).toHaveTextContent('2026-11-14')
    expect(banner).toHaveTextContent('Free plan limits')
  })

  it('says "1 day" at the last day', async () => {
    await setup(subscription({ endDate: '2026-11-10T06:00:00.000Z' }))
    render(<PlansPage />)
    expect(
      await screen.findByText(/Your PRO plan ends in 1 day\b/),
    ).toBeInTheDocument()
  })

  it('stays quiet when the plan ends in more than 7 days', async () => {
    await setup(subscription({ endDate: '2026-12-10T00:00:00.000Z' }))
    render(<PlansPage />)
    await screen.findAllByText('PRO')
    expect(screen.queryByText(/ends in/)).toBeNull()
  })

  it('never warns about the FREE plan', async () => {
    await setup(
      subscription({ plan: 'FREE', endDate: '2026-11-12T00:00:00.000Z' }),
    )
    render(<PlansPage />)
    await screen.findAllByText('FREE')
    expect(screen.queryByText(/ends in/)).toBeNull()
  })

  it('shows the expired banner, not the ending-soon one, once expired', async () => {
    await setup(
      subscription({ status: 'EXPIRED', endDate: '2026-11-09T00:00:00.000Z' }),
    )
    render(<PlansPage />)
    expect(await screen.findByText(/Your plan has expired/)).toBeInTheDocument()
    expect(screen.queryByText(/ends in/)).toBeNull()
  })
})

describe('PlansPage — email preference', () => {
  beforeEach(() => {
    toastError.mockClear()
  })

  it('shows the switch on a paid plan, on by default, once the stored value loads', async () => {
    await setup(subscription({ endDate: '2026-12-10T00:00:00.000Z' }), true)
    render(<PlansPage />)
    const toggle = await screen.findByRole('switch', {
      name: /Email me before my plan expires/,
    })
    await waitFor(() => expect(toggle).toBeEnabled())
    expect(toggle).toBeChecked()
  })

  it('reflects an opt-out', async () => {
    await setup(subscription({ endDate: '2026-12-10T00:00:00.000Z' }), false)
    render(<PlansPage />)
    const toggle = await screen.findByRole('switch', {
      name: /Email me before my plan expires/,
    })
    await waitFor(() => expect(toggle).toBeEnabled())
    expect(toggle).not.toBeChecked()
  })

  it('is not offered on the FREE plan, which sends nothing', async () => {
    await setup(subscription({ plan: 'FREE' }))
    render(<PlansPage />)
    await screen.findAllByText('FREE')
    expect(screen.queryByRole('switch')).toBeNull()
  })

  it('saves the new choice', async () => {
    const service = await setup(
      subscription({ endDate: '2026-12-10T00:00:00.000Z' }),
      true,
    )
    const user = userEvent.setup()
    render(<PlansPage />)
    const toggle = await screen.findByRole('switch', {
      name: /Email me before my plan expires/,
    })
    await waitFor(() => expect(toggle).toBeEnabled())
    await user.click(toggle)
    expect(service.updatePreferences).toHaveBeenCalledWith(false)
    await waitFor(() => expect(toggle).not.toBeChecked())
  })

  it('puts the switch back and says so when the save fails', async () => {
    const service = await setup(
      subscription({ endDate: '2026-12-10T00:00:00.000Z' }),
      true,
    )
    vi.mocked(service.updatePreferences).mockRejectedValue(new Error('500'))
    const user = userEvent.setup()
    render(<PlansPage />)
    const toggle = await screen.findByRole('switch', {
      name: /Email me before my plan expires/,
    })
    await waitFor(() => expect(toggle).toBeEnabled())
    await user.click(toggle)
    await waitFor(() => expect(toastError).toHaveBeenCalled())
    await waitFor(() => expect(toggle).toBeChecked())
  })
})
