import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import type {
  DailySummary,
  DailySummaryRow,
  DailySummaryResponse,
} from '@/services/daily-summary'

const mocks = vi.hoisted(() => ({
  state: {
    data: null as DailySummaryResponse | null,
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
  useDailySummary: () => mocks.state,
}))

import { DailySummaryPanel } from '../daily-summary-panel'

const summary = (over: Partial<DailySummary> = {}): DailySummary => ({
  workspaceName: 'Olefins Unit',
  windowStart: '2026-11-10T01:15:00.000Z',
  windowEnd: '2026-11-11T01:15:00.000Z',
  kpi: {
    watched: 12,
    alerted: 3,
    stillOpen: 1,
    recovered: 2,
    reachedCritical: 1,
  },
  rows: [
    {
      modelId: 'm1',
      model: 'Soft Sensor C',
      worst: 'alert',
      alerts: 4,
      now: 'alert',
      reason: 'Input outside training range',
      lastAlertAt: '2026-11-11T00:00:00.000Z',
      worstInput: 'Flow-10',
      outOfRangePct: 24.5,
      outOfRangeBand: 'crit',
      sdRatio: 1.31,
      sdBand: 'warn',
    },
  ],
  legend: { outOfRangeWarnPct: 5, outOfRangeCriticalPct: 20 },
  ...over,
})

const row = (over: Partial<DailySummaryRow> = {}): DailySummaryRow => {
  const [first] = summary().rows
  if (!first) throw new Error('fixture has no row')
  return { ...first, ...over }
}

const set = (over: Partial<typeof mocks.state>) => {
  mocks.state = {
    data: null,
    loading: false,
    error: false,
    retry: vi.fn(),
    ...over,
  }
}

const dates = ['2026-11-11', '2026-11-10', '2026-11-08']

describe('DailySummaryPanel', () => {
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
    render(<DailySummaryPanel workspaceId="ws1" />)
    expect(screen.getByLabelText('Loading daily summary')).toBeTruthy()
  })

  it('says so, with a retry, when the first load fails', () => {
    set({ error: true })
    render(<DailySummaryPanel workspaceId="ws1" />)
    expect(screen.getByText(/couldn.t load the daily summary/i)).toBeTruthy()
    screen.getByRole('button', { name: 'Try again' }).click()
    expect(mocks.state.retry).toHaveBeenCalled()
  })

  it('a failed step keeps the last day but says it failed', () => {
    set({
      error: true,
      data: { dates, date: '2026-11-11', summary: summary() },
    })
    render(<DailySummaryPanel workspaceId="ws1" date="2026-11-10" />)
    expect(screen.getByRole('alert').textContent).toMatch(
      /showing the last one/,
    )
    screen.getByRole('button', { name: 'Try again' }).click()
    expect(mocks.state.retry).toHaveBeenCalled()
  })

  it('the table names the time the snapshot was written, not a fixed 08:00', () => {
    set({
      data: {
        dates,
        date: '2026-11-11',
        // A restart at 14:00 plant time: the first tick wrote it at 14:15.
        summary: summary({ windowEnd: '2026-11-11T07:15:00.000Z' }),
      },
    })
    render(<DailySummaryPanel workspaceId="ws1" />)
    expect(screen.getByText('At 14:15')).toBeTruthy()
    expect(screen.queryByText('At 08:00')).toBeNull()
  })

  it('a gap day still has working arrows to the days around it', () => {
    set({ data: { dates, date: '2026-11-09', summary: null } })
    render(<DailySummaryPanel workspaceId="ws1" date="2026-11-09" />)
    expect(
      screen.getByRole('link', { name: 'Previous day' }).getAttribute('href'),
    ).toBe('/workspaces/ws1/alerts?tab=daily&date=2026-11-08')
    expect(
      screen.getByRole('link', { name: 'Next day' }).getAttribute('href'),
    ).toBe('/workspaces/ws1/alerts?tab=daily&date=2026-11-10')
  })

  it('a workspace with no summaries yet explains when one appears', () => {
    set({ data: { dates: [], date: null, summary: null } })
    render(<DailySummaryPanel workspaceId="ws1" />)
    expect(screen.getByText('No daily summary yet')).toBeTruthy()
    expect(screen.getByText(/written each morning/i)).toBeTruthy()
  })

  it('shows the day, its window on plant time, the KPIs and the model row', () => {
    set({ data: { dates, date: '2026-11-11', summary: summary() } })
    render(<DailySummaryPanel workspaceId="ws1" date="2026-11-11" />)
    expect(screen.getByText('11 Nov 2026')).toBeTruthy()
    expect(screen.getByText(/10 Nov 08:15 → 11 Nov 08:15/)).toBeTruthy()
    expect(screen.getByText('Reached critical')).toBeTruthy()
    expect(screen.getByText('Soft Sensor C')).toBeTruthy()
    expect(screen.getByText('24.5%')).toBeTruthy()
    expect(screen.getByText('1.31')).toBeTruthy()
    expect(screen.getByText('Flow-10')).toBeTruthy()
  })

  it('the model row opens that model', () => {
    set({ data: { dates, date: '2026-11-11', summary: summary() } })
    render(<DailySummaryPanel workspaceId="ws1" />)
    expect(
      screen
        .getByRole('link', { name: 'Open Soft Sensor C' })
        .getAttribute('href'),
    ).toBe('/models/m1')
  })

  it('the stepper walks the days that have a summary', () => {
    set({ data: { dates, date: '2026-11-10', summary: summary() } })
    render(<DailySummaryPanel workspaceId="ws1" />)
    expect(
      screen.getByRole('link', { name: 'Previous day' }).getAttribute('href'),
    ).toBe('/workspaces/ws1/alerts?tab=daily&date=2026-11-08')
    expect(
      screen.getByRole('link', { name: 'Next day' }).getAttribute('href'),
    ).toBe('/workspaces/ws1/alerts?tab=daily&date=2026-11-11')
  })

  it('on the newest day, Next is disabled rather than a dead link', () => {
    set({ data: { dates, date: '2026-11-11', summary: summary() } })
    render(<DailySummaryPanel workspaceId="ws1" />)
    expect(screen.queryByRole('link', { name: 'Next day' })).toBeNull()
    expect(
      (screen.getByRole('button', { name: 'Next day' }) as HTMLButtonElement)
        .disabled,
    ).toBe(true)
  })

  it('a quiet day reads All clear, with the KPIs but no table', () => {
    set({
      data: {
        dates,
        date: '2026-11-11',
        summary: summary({
          rows: [],
          kpi: {
            watched: 12,
            alerted: 0,
            stillOpen: 0,
            recovered: 0,
            reachedCritical: 0,
          },
        }),
      },
    })
    render(<DailySummaryPanel workspaceId="ws1" />)
    expect(screen.getByText('All clear')).toBeTruthy()
    expect(screen.getByText('Watched')).toBeTruthy()
    expect(screen.queryByRole('table')).toBeNull()
  })

  it('a date with no snapshot says so and still offers the stepper', () => {
    set({ data: { dates, date: '2026-11-09', summary: null } })
    render(<DailySummaryPanel workspaceId="ws1" date="2026-11-09" />)
    expect(screen.getByText('No summary for this date')).toBeTruthy()
    expect(screen.getByText('9 Nov 2026')).toBeTruthy()
  })

  it('missing figures read as a dash, never "null"', () => {
    set({
      data: {
        dates,
        date: '2026-11-11',
        summary: summary({
          rows: [
            {
              ...row(),
              now: null,
              worstInput: null,
              outOfRangePct: null,
              outOfRangeBand: null,
              sdRatio: null,
              sdBand: null,
            },
          ],
        }),
      },
    })
    const { container } = render(<DailySummaryPanel workspaceId="ws1" />)
    expect(container.textContent).not.toMatch(/null|undefined|NaN/)
  })
  describe('Send test', () => {
    it('sends, tells the user, nudges the bell, and opens the day it wrote', async () => {
      sendTest.mockResolvedValue({ data: { date: '2026-11-11', alerted: 2 } })
      const focus = vi.fn()
      window.addEventListener('focus', focus)
      set({ data: { dates, date: '2026-11-10', summary: summary() } })
      render(<DailySummaryPanel workspaceId="ws1" date="2026-11-10" />)
      screen.getByRole('button', { name: /send test/i }).click()
      await waitFor(() => expect(toast.success).toHaveBeenCalled())
      expect(sendTest).toHaveBeenCalledWith('ws1')
      expect(focus).toHaveBeenCalled()
      expect(nav.replace).toHaveBeenCalledWith(
        '/workspaces/ws1/alerts?tab=daily&date=2026-11-11',
      )
      window.removeEventListener('focus', focus)
    })

    it('already on that day: re-reads instead of navigating', async () => {
      sendTest.mockResolvedValue({ data: { date: '2026-11-11', alerted: 0 } })
      set({ data: { dates, date: '2026-11-11', summary: summary() } })
      render(<DailySummaryPanel workspaceId="ws1" date="2026-11-11" />)
      screen.getByRole('button', { name: /send test/i }).click()
      await waitFor(() => expect(mocks.state.retry).toHaveBeenCalled())
      expect(nav.replace).not.toHaveBeenCalled()
    })

    it('shows the server’s reason when it is refused', async () => {
      sendTest.mockRejectedValue(
        new Error('Viewers cannot send a test summary'),
      )
      set({ data: { dates, date: '2026-11-11', summary: summary() } })
      render(<DailySummaryPanel workspaceId="ws1" date="2026-11-11" />)
      screen.getByRole('button', { name: /send test/i }).click()
      await waitFor(() =>
        expect(toast.error).toHaveBeenCalledWith(
          'Viewers cannot send a test summary',
        ),
      )
      expect(nav.replace).not.toHaveBeenCalled()
    })

    it('is offered on the empty state too — where nothing exists yet', () => {
      set({ data: { dates: [], date: null, summary: null } })
      render(<DailySummaryPanel workspaceId="ws1" />)
      expect(screen.getByRole('button', { name: /send test/i })).toBeTruthy()
    })
  })
  describe('day picker', () => {
    const open = () => {
      set({ data: { dates, date: '2026-11-10', summary: summary() } })
      render(<DailySummaryPanel workspaceId="ws1" date="2026-11-10" />)
      screen.getByRole('button', { name: /pick a day/i }).click()
    }

    it('the date is a button that opens a calendar on that month', async () => {
      open()
      expect(await screen.findByRole('grid')).toBeTruthy()
      expect(screen.getByText(/november 2026/i)).toBeTruthy()
    })

    it('only days that have a summary can be picked', async () => {
      open()
      await screen.findByRole('grid')
      const day = (n: string) =>
        screen.getByRole('button', {
          name: new RegExp(`November ${n}(st|nd|rd|th)`),
        })
      expect((day('11') as HTMLButtonElement).disabled).toBe(false)
      expect((day('8') as HTMLButtonElement).disabled).toBe(false)
      expect((day('9') as HTMLButtonElement).disabled).toBe(true)
      expect((day('20') as HTMLButtonElement).disabled).toBe(true)
    })

    it('picking a day opens it', async () => {
      open()
      await screen.findByRole('grid')
      screen.getByRole('button', { name: /November 8(st|nd|rd|th)/ }).click()
      await waitFor(() =>
        expect(nav.push).toHaveBeenCalledWith(
          '/workspaces/ws1/alerts?tab=daily&date=2026-11-08',
        ),
      )
    })
  })
})
