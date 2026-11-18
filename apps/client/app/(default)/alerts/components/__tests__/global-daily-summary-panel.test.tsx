import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import type {
  DailySummary,
  GlobalSummaryResponse,
  SummaryQuery,
  SummaryRow,
  WorkspaceSummarySection,
} from '@/services/daily-summary'

const mocks = vi.hoisted(() => ({
  state: {
    data: null as GlobalSummaryResponse | null,
    loading: false,
    error: false,
    retry: vi.fn(),
  },
}))
const nav = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }))
vi.mock('next/navigation', () => ({ useRouter: () => nav }))
vi.mock('@/hooks/alerts/use-daily-summary', () => ({
  useGlobalSummary: () => mocks.state,
}))

import { GlobalDailySummaryPanel } from '../global-daily-summary-panel'

const query = (over: Partial<SummaryQuery> = {}): SummaryQuery => ({
  period: 'day',
  status: 'all',
  sort: 'open',
  page: 1,
  modelIds: [],
  workspaceIds: [],
  ...over,
})
const kpi = (alerted: number, stillOpen = 0) => ({
  watched: 10,
  alerted,
  stillOpen,
  recovered: alerted - stillOpen,
  reachedCritical: 0,
})
const row = (id: string): SummaryRow => ({
  modelId: id,
  model: `Model ${id}`,
  worst: 'warning',
  alerts: 1,
  daysAlerted: 1,
  lastStatus: 'warning',
  reason: 'r',
  lastAlertAt: '2026-11-17T00:00:00.000Z',
  worstInput: null,
  outOfRangePct: null,
  outOfRangeBand: null,
  sdRatio: null,
  sdBand: null,
  trend: [],
})
const section = (
  id: string,
  name: string,
  over: Partial<WorkspaceSummarySection> = {},
): WorkspaceSummarySection => ({
  workspaceId: id,
  workspaceName: name,
  kpi: kpi(1, 1),
  rows: [row(`${id}-m`)],
  totalRows: 1,
  moreRows: 0,
  ...over,
})
const snap = (name: string): DailySummary => ({
  workspaceName: name,
  windowStart: '2026-11-16T01:15:00.000Z',
  windowEnd: '2026-11-17T01:15:00.000Z',
  kpi: kpi(1, 1),
  rows: [],
  legend: { outOfRangeWarnPct: 5, outOfRangeCriticalPct: 20 },
})

const resp = (
  over: Partial<GlobalSummaryResponse> = {},
): GlobalSummaryResponse => ({
  period: 'day',
  range: {
    period: 'day',
    from: '2026-11-17',
    to: '2026-11-17',
    label: '17 Nov 2026',
    prev: '2026-11-16',
    next: '2026-11-18',
    days: 1,
  },
  dates: ['2026-11-17', '2026-11-16'],
  coverage: { daysWithData: 1, days: 1 },
  kpi: kpi(2, 1),
  chart: [],
  workspaces: [section('w1', 'Alpha')],
  totalWorkspaces: 1,
  page: 1,
  limit: 10,
  quiet: [{ workspaceId: 'w2', workspaceName: 'Beta' }],
  workspaceOptions: [
    { id: 'w1', name: 'Alpha' },
    { id: 'w2', name: 'Beta' },
  ],
  date: '2026-11-17',
  summaries: [
    { workspaceId: 'w1', workspaceName: 'Alpha', summary: snap('Alpha') },
  ],
  ...over,
})

const set = (over: Partial<typeof mocks.state>) => {
  mocks.state = {
    data: null,
    loading: false,
    error: false,
    retry: vi.fn(),
    ...over,
  }
}

describe('GlobalDailySummaryPanel (Summary tab, every workspace)', () => {
  beforeEach(() => {
    set({})
    nav.push.mockReset()
  })

  it('loading, then a failed first load with a retry', () => {
    set({ loading: true })
    const { unmount } = render(<GlobalDailySummaryPanel query={query()} />)
    expect(screen.getByLabelText('Loading summary')).toBeTruthy()
    unmount()
    set({ error: true })
    render(<GlobalDailySummaryPanel query={query()} />)
    screen.getByRole('button', { name: 'Try again' }).click()
    expect(mocks.state.retry).toHaveBeenCalled()
  })

  it('nothing anywhere yet explains when summaries appear', () => {
    set({
      data: resp({
        dates: [],
        workspaces: [],
        quiet: [],
        totalWorkspaces: 0,
        summaries: [],
      }),
    })
    render(<GlobalDailySummaryPanel query={query()} />)
    expect(screen.getByText('No summary yet')).toBeTruthy()
  })

  it('a workspace that alerted is its own table; the quiet ones are one All clear line', () => {
    set({ data: resp() })
    render(<GlobalDailySummaryPanel query={query()} />)
    expect(screen.getByRole('heading', { name: 'Alpha' })).toBeTruthy()
    expect(screen.getByText('Model w1-m')).toBeTruthy()
    expect(screen.getByText('All clear in 1 workspace')).toBeTruthy()
    expect(screen.getByText('2 workspaces with a summary')).toBeTruthy()
    // A Day's status column names that workspace's own snapshot time.
    expect(screen.getByText('At 08:15')).toBeTruthy()
  })

  it('"Open in workspace" keeps the period and filters, but not the workspace pick', () => {
    set({ data: resp() })
    render(
      <GlobalDailySummaryPanel
        query={query({
          period: 'week',
          anchor: '2026-11-17',
          status: 'open',
          workspaceIds: ['w1'],
          page: 2,
        })}
      />,
    )
    expect(
      screen
        .getByRole('link', { name: /open in workspace/i })
        .getAttribute('href'),
    ).toBe(
      '/workspaces/w1/alerts?tab=summary&period=week&anchor=2026-11-17&status=open',
    )
  })

  it('a workspace with many models shows ten and says how many more', () => {
    set({
      data: resp({
        workspaces: [section('w1', 'Alpha', { totalRows: 13, moreRows: 3 })],
      }),
    })
    render(<GlobalDailySummaryPanel query={query()} />)
    expect(screen.getByText(/3 more models/)).toBeTruthy()
  })

  it('pages the workspaces ten at a time', () => {
    set({ data: resp({ totalWorkspaces: 23, page: 1 }) })
    render(<GlobalDailySummaryPanel query={query()} />)
    expect(screen.getByText('1–10 of 23 workspaces')).toBeTruthy()
    expect(
      screen.getByRole('link', { name: 'Next' }).getAttribute('href'),
    ).toBe('/alerts?tab=summary&page=2')
  })

  it('the workspace filter picks workspaces', async () => {
    set({ data: resp() })
    render(<GlobalDailySummaryPanel query={query()} />)
    fireEvent.click(screen.getByRole('button', { name: 'Workspaces filter' }))
    fireEvent.click(await screen.findByRole('option', { name: 'Beta' }))
    expect(nav.push).toHaveBeenCalledWith('/alerts?tab=summary&workspaceIds=w2')
  })

  it('a Year shows a bar per month and the coverage', () => {
    const months = [
      'Jan',
      'Feb',
      'Mar',
      'Apr',
      'May',
      'Jun',
      'Jul',
      'Aug',
      'Sep',
      'Oct',
      'Nov',
      'Dec',
    ]
    set({
      data: resp({
        period: 'year',
        range: {
          period: 'year',
          from: '2026-01-01',
          to: '2026-12-31',
          label: '2026',
          prev: '2025-01-01',
          next: '2027-01-01',
          days: 365,
        },
        coverage: { daysWithData: 40, days: 321 },
        chart: months.map((label, i) => ({
          label,
          from: `2026-${String(i + 1).padStart(2, '0')}-01`,
          to: '',
          value: i === 10 ? 3 : 0,
        })),
        summaries: [],
      }),
    })
    render(<GlobalDailySummaryPanel query={query({ period: 'year' })} />)
    expect(screen.getByText('Models alerting per month')).toBeTruthy()
    expect(screen.getByRole('img', { name: /Nov 3/ })).toBeTruthy()
    expect(screen.getByText(/Data for 40 of 321 days/)).toBeTruthy()
  })

  it('filters that match nothing say so', () => {
    set({ data: resp({ workspaces: [], totalWorkspaces: 0 }) })
    render(<GlobalDailySummaryPanel query={query({ q: 'zzz' })} />)
    expect(screen.getByText('Nothing matches these filters')).toBeTruthy()
  })
})
