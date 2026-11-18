import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import type { SummaryRange } from '@/services/daily-summary'
import { PeriodBar } from '../period-bar'

const range = (over: Partial<SummaryRange>): SummaryRange => ({
  period: 'month',
  from: '2026-11-01',
  to: '2026-11-30',
  label: 'November 2026',
  prev: '2026-10-01',
  next: '2026-12-01',
  days: 30,
  ...over,
})
const dates = ['2026-11-17', '2026-10-03', '2025-12-30']

function setup(r: SummaryRange) {
  const onAnchor = vi.fn()
  const onPeriod = vi.fn()
  render(
    <PeriodBar
      range={r}
      dates={dates}
      hrefFor={a => `/x?anchor=${a}`}
      onAnchor={onAnchor}
      onPeriod={onPeriod}
    />,
  )
  return { onAnchor, onPeriod }
}

describe('PeriodBar', () => {
  it('Month: twelve months, only ones with data, picks the first of the month', () => {
    const { onAnchor } = setup(range({}))
    fireEvent.click(screen.getByRole('button', { name: /pick a month/i }))
    const oct = screen.getByRole('button', { name: 'Oct' }) as HTMLButtonElement
    const jun = screen.getByRole('button', { name: 'Jun' }) as HTMLButtonElement
    expect(jun.disabled).toBe(true)
    expect(
      screen.getByRole('button', { name: 'Nov' }).getAttribute('aria-pressed'),
    ).toBe('true')
    oct.click()
    expect(onAnchor).toHaveBeenCalledWith('2026-10-01')
  })

  it('Month: the year arrows reach the years that have data', () => {
    const { onAnchor } = setup(range({}))
    fireEvent.click(screen.getByRole('button', { name: /pick a month/i }))
    expect(
      (screen.getByRole('button', { name: 'Next year' }) as HTMLButtonElement)
        .disabled,
    ).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: 'Previous year' }))
    expect(screen.getByText('2025')).toBeTruthy()
    screen.getByRole('button', { name: 'Dec' }).click()
    expect(onAnchor).toHaveBeenCalledWith('2025-12-01')
  })

  it('Year: the years with data, picks 1 January', () => {
    const { onAnchor } = setup(
      range({
        period: 'year',
        from: '2026-01-01',
        to: '2026-12-31',
        label: '2026',
        prev: '2025-01-01',
        next: '2027-01-01',
      }),
    )
    fireEvent.click(screen.getByRole('button', { name: /pick a year/i }))
    screen.getByRole('button', { name: '2025' }).click()
    expect(onAnchor).toHaveBeenCalledWith('2025-01-01')
  })

  it('Week: any day picks the week around it', async () => {
    const { onAnchor } = setup(
      range({
        period: 'week',
        from: '2026-11-16',
        to: '2026-11-22',
        label: '16 – 22 Nov 2026',
        prev: '2026-11-09',
        next: '2026-11-23',
        days: 7,
      }),
    )
    fireEvent.click(screen.getByRole('button', { name: /pick a week/i }))
    await screen.findByRole('grid')
    fireEvent.click(
      screen.getByRole('button', { name: /November 12(st|nd|rd|th)/ }),
    )
    expect(onAnchor).toHaveBeenCalledWith('2026-11-12')
  })

  it('a longer period steps one at a time while there is data that way', () => {
    setup(range({}))
    expect(
      screen.getByRole('link', { name: 'Previous month' }).getAttribute('href'),
    ).toBe('/x?anchor=2026-10-01')
    // The newest summary is in November: no later month to go to.
    expect(
      (screen.getByRole('button', { name: 'Next month' }) as HTMLButtonElement)
        .disabled,
    ).toBe(true)
  })

  it('the period toggle reports the period picked', () => {
    const { onPeriod } = setup(range({}))
    fireEvent.click(screen.getByRole('radio', { name: 'Year' }))
    expect(onPeriod).toHaveBeenCalledWith('year')
  })
})
