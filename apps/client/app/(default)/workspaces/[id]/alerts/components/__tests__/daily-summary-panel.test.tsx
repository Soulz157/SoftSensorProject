import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import type {
  DailySummary,
  SummaryQuery,
  SummaryRange,
  SummaryRow,
  WorkspaceSummaryResponse,
} from '@/services/daily-summary'

const mocks = vi.hoisted(() => ({
  state: {
    data: null as WorkspaceSummaryResponse | null,
    loading: false,
    error: false,
    retry: vi.fn(),
  },
}))
const nav = vi.hoisted(() => ({ replace: vi.fn(), push: vi.fn() }))
vi.mock('next/navigation', () => ({ useRouter: () => nav }))
const sendTest = vi.hoisted(() => vi.fn())
vi.mock('@/services/daily-summary', () => ({
  dailySummaryService: { sendTest: (id: string) => sendTest(id) },
}))
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))
vi.mock('sonner', () => ({ toast }))
vi.mock('@/hooks/alerts/use-daily-summary', () => ({
  useSummary: () => mocks.state,
}))

import { DailySummaryPanel } from '../daily-summary-panel'

const BASE = '/workspaces/ws1/alerts?tab=summary'

const query = (over: Partial<SummaryQuery> = {}): SummaryQuery => ({
  period: 'day',
  status: 'all',
  sort: 'open',
  page: 1,
  modelIds: [],
  workspaceIds: [],
  ...over,
})

const snapshot = (over: Partial<DailySummary> = {}): DailySummary => ({
  workspaceName: 'Olefins Unit',
  windowStart: '2026-11-10T01:15:00.000Z',
  windowEnd: '2026-11-11T01:15:00.000Z',
  kpi: {
    watched: 12,
    alerted: 1,
    stillOpen: 1,
    recovered: 0,
    reachedCritical: 1,
  },
  rows: [],
  legend: { outOfRangeWarnPct: 5, outOfRangeCriticalPct: 20 },
  ...over,
})

const row = (over: Partial<SummaryRow> = {}): SummaryRow => ({
  modelId: 'm1',
  model: 'Soft Sensor C',
  worst: 'alert',
  alerts: 4,
  daysAlerted: 1,
  lastStatus: 'alert',
  reason: 'Input outside training range',
  lastAlertAt: '2026-11-11T00:00:00.000Z',
  worstInput: 'Flow-10',
  outOfRangePct: 24.5,
  outOfRangeBand: 'crit',
  sdRatio: 1.31,
  sdBand: 'warn',
  trend: [],
  ...over,
})

const dayRange = (d: string): SummaryRange => ({
  period: 'day',
  from: d,
  to: d,
  label: `${Number(d.slice(8))} Nov 2026`,
  prev: '',
  next: '',
  days: 1,
})
const WEEK: SummaryRange = {
  period: 'week',
  from: '2026-11-09',
  to: '2026-11-15',
  label: '9 – 15 Nov 2026',
  prev: '2026-11-02',
  next: '2026-11-16',
  days: 7,
}
const dates = ['2026-11-11', '2026-11-10', '2026-11-08']

/** A Day answer, as the server gives one: the snapshot plus its rows. */
const day = (
  d: string,
  snap: DailySummary | null = snapshot(),
  rows: SummaryRow[] = snap ? [row()] : [],
): WorkspaceSummaryResponse => ({
  period: 'day',
  range: dayRange(d),
  dates,
  coverage: { daysWithData: snap ? 1 : 0, days: 1 },
  kpi: snap?.kpi ?? {
    watched: 0,
    alerted: 0,
    stillOpen: 0,
    recovered: 0,
    reachedCritical: 0,
  },
  chart: [],
  rows,
  totalRows: rows.length,
  page: 1,
  limit: 25,
  models: rows.map(r => ({ id: r.modelId, name: r.model })),
  legend: snap?.legend ?? null,
  date: d,
  summary: snap,
})

const week = (
  over: Partial<WorkspaceSummaryResponse> = {},
): WorkspaceSummaryResponse => ({
  ...day('2026-11-11'),
  period: 'week',
  range: WEEK,
  coverage: { daysWithData: 3, days: 7 },
  chart: [
    'Mon 9',
    'Tue 10',
    'Wed 11',
    'Thu 12',
    'Fri 13',
    'Sat 14',
    'Sun 15',
  ].map((label, i) => ({
    label,
    from: `2026-11-${9 + i}`,
    to: `2026-11-${9 + i}`,
    value: i === 2 ? 2 : 0,
  })),
  rows: [
    row({
      daysAlerted: 3,
      alerts: 9,
      lastStatus: 'normal',
      trend: [0, 2, 4, 0, 3, 0, 0],
    }),
  ],
  totalRows: 1,
  date: null,
  summary: null,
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

describe('DailySummaryPanel (Summary tab)', () => {
  beforeEach(() => {
    set({})
    nav.replace.mockReset()
    nav.push.mockReset()
    sendTest.mockReset()
    toast.success.mockReset()
    toast.error.mockReset()
  })

  it('shows skeletons while the first answer loads', () => {
    set({ loading: true })
    render(<DailySummaryPanel workspaceId="ws1" query={query()} />)
    expect(screen.getByLabelText('Loading summary')).toBeTruthy()
  })

  it('says so, with a retry, when the first load fails', () => {
    set({ error: true })
    render(<DailySummaryPanel workspaceId="ws1" query={query()} />)
    expect(screen.getByText(/couldn.t load the summary/i)).toBeTruthy()
    screen.getByRole('button', { name: 'Try again' }).click()
    expect(mocks.state.retry).toHaveBeenCalled()
  })

  it('a failed step keeps the last view but says it failed', () => {
    set({ error: true, data: day('2026-11-11') })
    render(
      <DailySummaryPanel
        workspaceId="ws1"
        query={query({ anchor: '2026-11-10' })}
      />,
    )
    expect(screen.getByRole('alert').textContent).toMatch(
      /showing the last one/,
    )
  })

  it('a workspace with no summaries yet explains when one appears, and offers Send test', () => {
    set({ data: { ...day('2026-11-17', null), dates: [] } })
    render(<DailySummaryPanel workspaceId="ws1" query={query()} />)
    expect(screen.getByText('No summary yet')).toBeTruthy()
    expect(screen.getByRole('button', { name: /send test/i })).toBeTruthy()
  })

  describe('Day', () => {
    it('shows the day, its window on plant time, the KPIs and the snapshot columns', () => {
      set({ data: day('2026-11-11') })
      render(<DailySummaryPanel workspaceId="ws1" query={query()} />)
      expect(screen.getByText('11 Nov 2026')).toBeTruthy()
      expect(screen.getByText(/10 Nov 08:15 → 11 Nov 08:15/)).toBeTruthy()
      // KPI tile and the status chip.
      expect(screen.getAllByText('Reached critical')).toHaveLength(2)
      expect(screen.getByText('Soft Sensor C')).toBeTruthy()
      expect(screen.getByText('24.5%')).toBeTruthy()
      expect(screen.getByText('1.31')).toBeTruthy()
      expect(screen.getByText('Flow-10')).toBeTruthy()
      expect(screen.queryByText('Trend')).toBeNull()
      // No per-day chart on a single day.
      expect(screen.queryByText('Models alerting per day')).toBeNull()
    })

    it('the status column names the time the snapshot was written, not a fixed 08:00', () => {
      set({
        data: day(
          '2026-11-11',
          snapshot({ windowEnd: '2026-11-11T07:15:00.000Z' }),
        ),
      })
      render(<DailySummaryPanel workspaceId="ws1" query={query()} />)
      expect(screen.getByText('At 14:15')).toBeTruthy()
    })

    it('the stepper walks the days that have a summary; a gap day still has arrows', () => {
      set({ data: day('2026-11-09', null) })
      render(
        <DailySummaryPanel
          workspaceId="ws1"
          query={query({ anchor: '2026-11-09' })}
        />,
      )
      expect(screen.getByText('No summary for this day')).toBeTruthy()
      expect(
        screen.getByRole('link', { name: 'Previous day' }).getAttribute('href'),
      ).toBe(`${BASE}&anchor=2026-11-08`)
      expect(
        screen.getByRole('link', { name: 'Next day' }).getAttribute('href'),
      ).toBe(`${BASE}&anchor=2026-11-10`)
    })

    it('on the newest day, Next is disabled rather than a dead link', () => {
      set({ data: day('2026-11-11') })
      render(<DailySummaryPanel workspaceId="ws1" query={query()} />)
      expect(screen.queryByRole('link', { name: 'Next day' })).toBeNull()
      expect(
        (screen.getByRole('button', { name: 'Next day' }) as HTMLButtonElement)
          .disabled,
      ).toBe(true)
    })

    it('a quiet day reads All clear, with the KPIs but no table', () => {
      set({
        data: day(
          '2026-11-11',
          snapshot({
            kpi: {
              watched: 12,
              alerted: 0,
              stillOpen: 0,
              recovered: 0,
              reachedCritical: 0,
            },
          }),
          [],
        ),
      })
      render(<DailySummaryPanel workspaceId="ws1" query={query()} />)
      expect(screen.getByText('All clear')).toBeTruthy()
      expect(screen.getByText('Watched')).toBeTruthy()
      expect(screen.queryByRole('table')).toBeNull()
    })

    it('missing figures read as a dash, never "null"', () => {
      set({
        data: day('2026-11-11', snapshot(), [
          row({
            lastStatus: null,
            worstInput: null,
            outOfRangePct: null,
            outOfRangeBand: null,
            sdRatio: null,
            sdBand: null,
          }),
        ]),
      })
      const { container } = render(
        <DailySummaryPanel workspaceId="ws1" query={query()} />,
      )
      expect(container.textContent).not.toMatch(/null|undefined|NaN/)
    })

    it('the model row opens that model', () => {
      set({ data: day('2026-11-11') })
      render(<DailySummaryPanel workspaceId="ws1" query={query()} />)
      expect(
        screen
          .getByRole('link', { name: 'Open Soft Sensor C' })
          .getAttribute('href'),
      ).toBe('/models/m1')
    })

    it('only days that have a summary can be picked, and picking one opens it', async () => {
      set({ data: day('2026-11-10') })
      render(
        <DailySummaryPanel
          workspaceId="ws1"
          query={query({ anchor: '2026-11-10' })}
        />,
      )
      screen.getByRole('button', { name: /pick a day/i }).click()
      await screen.findByRole('grid')
      const d = (n: string) =>
        screen.getByRole('button', {
          name: new RegExp(`November ${n}(st|nd|rd|th)`),
        }) as HTMLButtonElement
      expect(d('11').disabled).toBe(false)
      expect(d('9').disabled).toBe(true)
      d('8').click()
      await waitFor(() =>
        expect(nav.push).toHaveBeenCalledWith(`${BASE}&anchor=2026-11-08`),
      )
    })
  })

  describe('Week / Month / Year', () => {
    it('merges the days: days alerted, last status, a trend, a chart, and coverage', () => {
      set({ data: week() })
      render(
        <DailySummaryPanel
          workspaceId="ws1"
          query={query({ period: 'week', anchor: '2026-11-11' })}
        />,
      )
      expect(screen.getByText('9 – 15 Nov 2026')).toBeTruthy()
      expect(screen.getByText('Days alerted')).toBeTruthy()
      expect(screen.getByText('Last status')).toBeTruthy()
      expect(screen.getByText('Trend')).toBeTruthy()
      expect(screen.getByText('Models alerting per day')).toBeTruthy()
      expect(screen.getByText('Data for 3 of 7 days')).toBeTruthy()
      expect(
        screen.getByRole('img', {
          name: /Alerts: Tue 10 2, Wed 11 4, Fri 13 3/,
        }),
      ).toBeTruthy()
      // The snapshot-only columns are a Day's.
      expect(screen.queryByText('Worst input')).toBeNull()
    })

    it('the arrows step a week at a time, never past the data', () => {
      set({ data: week() })
      render(
        <DailySummaryPanel
          workspaceId="ws1"
          query={query({ period: 'week', anchor: '2026-11-11' })}
        />,
      )
      expect(
        screen
          .getByRole('link', { name: 'Previous week' })
          .getAttribute('href'),
      ).toBe(`${BASE}&period=week&anchor=2026-11-02`)
      // The newest summary (11 Nov) is inside this week: nothing newer.
      expect(
        (screen.getByRole('button', { name: 'Next week' }) as HTMLButtonElement)
          .disabled,
      ).toBe(true)
    })

    it('switching period keeps the anchor and the filters, back on page 1', () => {
      set({ data: day('2026-11-11') })
      render(
        <DailySummaryPanel
          workspaceId="ws1"
          query={query({ anchor: '2026-11-11', status: 'open', page: 3 })}
        />,
      )
      fireEvent.click(screen.getByRole('radio', { name: 'Month' }))
      expect(nav.push).toHaveBeenCalledWith(
        `${BASE}&period=month&anchor=2026-11-11&status=open`,
      )
    })
  })

  describe('filters', () => {
    it('a status chip filters, back on page 1', () => {
      set({ data: week() })
      render(
        <DailySummaryPanel
          workspaceId="ws1"
          query={query({ period: 'week', page: 2 })}
        />,
      )
      fireEvent.click(screen.getByRole('radio', { name: 'Still open' }))
      expect(nav.push).toHaveBeenCalledWith(`${BASE}&period=week&status=open`)
    })

    it('the models filter offers the models seen in the period and picks them', async () => {
      set({
        data: week({
          models: [
            { id: 'm1', name: 'Soft Sensor C' },
            { id: 'm2', name: 'Dryer' },
          ],
        }),
      })
      render(
        <DailySummaryPanel
          workspaceId="ws1"
          query={query({ period: 'week' })}
        />,
      )
      fireEvent.click(screen.getByRole('button', { name: 'Models filter' }))
      fireEvent.click(await screen.findByRole('option', { name: 'Dryer' }))
      expect(nav.push).toHaveBeenCalledWith(`${BASE}&period=week&modelIds=m2`)
    })

    it('typing a search waits for a pause, then applies it', async () => {
      vi.useFakeTimers()
      try {
        set({ data: week() })
        render(
          <DailySummaryPanel
            workspaceId="ws1"
            query={query({ period: 'week' })}
          />,
        )
        const box = screen.getByRole('searchbox', { name: 'Search model' })
        fireEvent.change(box, { target: { value: 'dr' } })
        fireEvent.change(box, { target: { value: 'dryer' } })
        expect(nav.push).not.toHaveBeenCalled()
        vi.advanceTimersByTime(400)
        expect(nav.push).toHaveBeenCalledTimes(1)
        expect(nav.push).toHaveBeenCalledWith(`${BASE}&period=week&q=dryer`)
      } finally {
        vi.useRealTimers()
      }
    })

    it('nothing matching says so, with Clear filters', () => {
      set({ data: week({ rows: [], totalRows: 0 }) })
      render(
        <DailySummaryPanel
          workspaceId="ws1"
          query={query({ period: 'week', status: 'critical' })}
        />,
      )
      expect(screen.getByText('Nothing matches these filters')).toBeTruthy()
      fireEvent.click(screen.getByRole('button', { name: /clear filters/i }))
      expect(nav.push).toHaveBeenCalledWith(`${BASE}&period=week`)
    })

    it('many models page 25 at a time, as links that keep the view', () => {
      set({ data: week({ totalRows: 60, page: 2 }) })
      render(
        <DailySummaryPanel
          workspaceId="ws1"
          query={query({ period: 'week', status: 'open', page: 2 })}
        />,
      )
      expect(screen.getByText('26–50 of 60 models')).toBeTruthy()
      expect(
        screen.getByRole('link', { name: 'Next' }).getAttribute('href'),
      ).toBe(`${BASE}&period=week&status=open&page=3`)
      expect(
        screen.getByRole('link', { name: 'Previous' }).getAttribute('href'),
      ).toBe(`${BASE}&period=week&status=open`)
    })
  })

  describe('Send test', () => {
    it('sends, tells the user, nudges the bell, and opens the day it wrote', async () => {
      sendTest.mockResolvedValue({ data: { date: '2026-11-11', alerted: 2 } })
      const focus = vi.fn()
      window.addEventListener('focus', focus)
      set({ data: week() })
      render(
        <DailySummaryPanel
          workspaceId="ws1"
          query={query({ period: 'week' })}
        />,
      )
      screen.getByRole('button', { name: /send test/i }).click()
      await waitFor(() => expect(toast.success).toHaveBeenCalled())
      expect(sendTest).toHaveBeenCalledWith('ws1')
      expect(focus).toHaveBeenCalled()
      expect(nav.replace).toHaveBeenCalledWith(`${BASE}&anchor=2026-11-11`)
      window.removeEventListener('focus', focus)
    })

    it('already on that day: re-reads instead of navigating', async () => {
      sendTest.mockResolvedValue({ data: { date: '2026-11-11', alerted: 0 } })
      set({ data: day('2026-11-11') })
      render(
        <DailySummaryPanel
          workspaceId="ws1"
          query={query({ anchor: '2026-11-11' })}
        />,
      )
      screen.getByRole('button', { name: /send test/i }).click()
      await waitFor(() => expect(mocks.state.retry).toHaveBeenCalled())
      expect(nav.replace).not.toHaveBeenCalled()
    })

    it('shows the server’s reason when it is refused', async () => {
      sendTest.mockRejectedValue(
        new Error('Viewers cannot send a test summary'),
      )
      set({ data: day('2026-11-11') })
      render(<DailySummaryPanel workspaceId="ws1" query={query()} />)
      screen.getByRole('button', { name: /send test/i }).click()
      await waitFor(() =>
        expect(toast.error).toHaveBeenCalledWith(
          'Viewers cannot send a test summary',
        ),
      )
    })
  })
})
