import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import type {
  DailySummary,
  DailySummaryListResponse,
} from '@/services/daily-summary'

const h = vi.hoisted(() => ({
  state: {
    data: null as DailySummaryListResponse | null,
    loading: false,
    error: false,
    retry: vi.fn(),
  },
  asked: [] as (string | undefined)[],
  push: vi.fn(),
}))
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: h.push }) }))
vi.mock('@/hooks/alerts/use-daily-summary', () => ({
  useDailySummaries: (date?: string) => {
    h.asked.push(date)
    return h.state
  },
}))

import { GlobalDailySummaryPanel } from '../global-daily-summary-panel'

const summary = (
  alerted: number,
  stillOpen: number,
  model = 'Soft Sensor C',
): DailySummary => ({
  workspaceName: 'x',
  windowStart: '2026-11-16T01:15:00.000Z',
  windowEnd: '2026-11-17T01:15:00.000Z',
  kpi: { watched: 10, alerted, stillOpen, recovered: 0, reachedCritical: 0 },
  rows:
    alerted === 0
      ? []
      : [
          {
            modelId: `m-${model}`,
            model,
            worst: 'alert',
            alerts: 2,
            now: 'alert',
            reason: 'Input outside training range',
            lastAlertAt: '2026-11-17T00:00:00.000Z',
            worstInput: 'Flow-10',
            outOfRangePct: 24.5,
            outOfRangeBand: 'crit',
            sdRatio: 1.2,
            sdBand: 'ok',
          },
        ],
  legend: { outOfRangeWarnPct: 5, outOfRangeCriticalPct: 20 },
})

const set = (over: Partial<typeof h.state>) => {
  h.state = {
    data: null,
    loading: false,
    error: false,
    retry: vi.fn(),
    ...over,
  }
}
const dates = ['2026-11-17', '2026-11-16']

describe('GlobalDailySummaryPanel', () => {
  beforeEach(() => {
    set({})
    h.asked = []
    h.push.mockReset()
  })

  it('shows one day across workspaces: summed KPIs, a table per workspace that alerted', () => {
    set({
      data: {
        dates,
        date: '2026-11-17',
        summaries: [
          {
            workspaceId: 'w1',
            workspaceName: 'Olefins Unit',
            summary: summary(2, 1, 'Model A'),
          },
          {
            workspaceId: 'w2',
            workspaceName: 'Aromatics',
            summary: summary(1, 0, 'Model B'),
          },
          {
            workspaceId: 'w3',
            workspaceName: 'Utilities',
            summary: summary(0, 0),
          },
        ],
      },
    })
    render(<GlobalDailySummaryPanel date="2026-11-17" />)
    expect(screen.getByText('17 Nov 2026')).toBeTruthy()
    expect(screen.getByText('Olefins Unit')).toBeTruthy()
    expect(screen.getByText('Model A')).toBeTruthy()
    expect(screen.getByText('Model B')).toBeTruthy()
    expect(screen.getAllByRole('table')).toHaveLength(2)
    // 10 + 10 + 10 watched across the three.
    expect(screen.getByText('30')).toBeTruthy()
    expect(screen.getByText('3 workspaces with a summary')).toBeTruthy()
  })

  it('quiet workspaces are one "All clear in" line, each a link to its own day', () => {
    set({
      data: {
        dates,
        date: '2026-11-17',
        summaries: [
          {
            workspaceId: 'w3',
            workspaceName: 'Utilities',
            summary: summary(0, 0),
          },
        ],
      },
    })
    render(<GlobalDailySummaryPanel />)
    expect(screen.getByText(/All clear in 1 workspace/)).toBeTruthy()
    expect(
      screen.getByRole('link', { name: 'Utilities' }).getAttribute('href'),
    ).toBe('/workspaces/w3/alerts?tab=daily&date=2026-11-17')
    expect(screen.queryByRole('table')).toBeNull()
  })

  it('each workspace opens its own Daily summary for the same day', () => {
    set({
      data: {
        dates,
        date: '2026-11-17',
        summaries: [
          {
            workspaceId: 'w1',
            workspaceName: 'Olefins Unit',
            summary: summary(2, 1),
          },
        ],
      },
    })
    render(<GlobalDailySummaryPanel />)
    expect(
      screen
        .getByRole('link', { name: /open in workspace/i })
        .getAttribute('href'),
    ).toBe('/workspaces/w1/alerts?tab=daily&date=2026-11-17')
  })

  it('the stepper walks days on the global page', () => {
    set({
      data: {
        dates,
        date: '2026-11-17',
        summaries: [
          {
            workspaceId: 'w1',
            workspaceName: 'Olefins Unit',
            summary: summary(1, 0),
          },
        ],
      },
    })
    render(<GlobalDailySummaryPanel />)
    expect(
      screen.getByRole('link', { name: 'Previous day' }).getAttribute('href'),
    ).toBe('/alerts?tab=daily&date=2026-11-16')
  })

  it('a malformed date asks for the latest instead', () => {
    set({ data: { dates: [], date: null, summaries: [] } })
    render(<GlobalDailySummaryPanel date="garbage" />)
    expect(h.asked).toEqual([undefined])
    expect(screen.getByText('No daily summary yet')).toBeTruthy()
  })

  it('a day with no workspace summary says so', () => {
    set({ data: { dates, date: '2026-11-15', summaries: [] } })
    render(<GlobalDailySummaryPanel date="2026-11-15" />)
    expect(screen.getByText('No summary for this date')).toBeTruthy()
  })

  it('loading, error with retry, and a failed step keeping the last day', () => {
    set({ loading: true })
    const { unmount } = render(<GlobalDailySummaryPanel />)
    expect(screen.getByLabelText('Loading daily summary')).toBeTruthy()
    unmount()
    set({ error: true })
    const second = render(<GlobalDailySummaryPanel />)
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(h.state.retry).toHaveBeenCalled()
    second.unmount()
    set({
      error: true,
      data: {
        dates,
        date: '2026-11-17',
        summaries: [
          {
            workspaceId: 'w1',
            workspaceName: 'Olefins Unit',
            summary: summary(1, 0),
          },
        ],
      },
    })
    render(<GlobalDailySummaryPanel date="2026-11-16" />)
    expect(screen.getByRole('alert').textContent).toMatch(
      /showing the last one/,
    )
  })
})
