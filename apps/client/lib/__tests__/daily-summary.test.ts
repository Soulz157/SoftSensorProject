import { describe, expect, it } from 'vitest'
import {
  NOW_CLASS,
  NOW_LABEL,
  bandClass,
  dateToLocalDate,
  dayLabel,
  localDateToDate,
  neighbourDates,
  sumKpis,
  validDate,
  plantStamp,
  windowLabel,
} from '../daily-summary'

describe('neighbourDates', () => {
  const dates = ['2026-11-11', '2026-11-10', '2026-11-08']

  it('older is further down the newest-first list, newer is up', () => {
    expect(neighbourDates(dates, '2026-11-10')).toEqual({
      older: '2026-11-08',
      newer: '2026-11-11',
    })
  })

  it('has no neighbour past either end', () => {
    expect(neighbourDates(dates, '2026-11-11')).toEqual({
      older: '2026-11-10',
      newer: null,
    })
    expect(neighbourDates(dates, '2026-11-08').older).toBeNull()
  })

  it('a gap day (no summary) steps to the nearest days that have one', () => {
    expect(neighbourDates(dates, '2026-11-09')).toEqual({
      older: '2026-11-08',
      newer: '2026-11-10',
    })
    // Past either end of what exists.
    expect(neighbourDates(dates, '2026-12-01')).toEqual({
      older: '2026-11-11',
      newer: null,
    })
    expect(neighbourDates(dates, '2026-01-01')).toEqual({
      older: null,
      newer: '2026-11-08',
    })
  })

  it('no current day or no days at all has no neighbours', () => {
    expect(neighbourDates(dates, null)).toEqual({ older: null, newer: null })
    expect(neighbourDates([], '2026-11-11')).toEqual({
      older: null,
      newer: null,
    })
  })
})

describe('validDate', () => {
  it('passes a well-formed day and drops anything else to "latest"', () => {
    expect(validDate('2026-11-11')).toBe('2026-11-11')
    expect(validDate('garbage')).toBeUndefined()
    expect(validDate('11-11-2026')).toBeUndefined()
    expect(validDate('')).toBeUndefined()
    expect(validDate(undefined)).toBeUndefined()
  })
})

describe('plant time', () => {
  it('reads an instant on the Bangkok wall clock (UTC+7)', () => {
    expect(plantStamp('2026-11-11T01:15:00.000Z')).toBe('11 Nov 08:15')
  })

  it('rolls into the next plant day after 17:00 UTC', () => {
    expect(plantStamp('2026-11-10T18:30:00.000Z')).toBe('11 Nov 01:30')
  })

  it('labels the window, or nothing when an end is unreadable', () => {
    expect(
      windowLabel('2026-11-10T01:15:00.000Z', '2026-11-11T01:15:00.000Z'),
    ).toBe('10 Nov 08:15 → 11 Nov 08:15')
    expect(windowLabel('nope', '2026-11-11T01:15:00.000Z')).toBe('')
    expect(plantStamp('nope')).toBeNull()
  })

  it('words a plant-local day, and leaves a malformed one alone', () => {
    expect(dayLabel('2026-11-11')).toBe('11 Nov 2026')
    expect(dayLabel('2026-01-05')).toBe('5 Jan 2026')
    expect(dayLabel('garbage')).toBe('garbage')
    expect(dayLabel('2026-13-05')).toBe('2026-13-05')
  })
})

describe('status words and colours', () => {
  it('every state a model can be in has a word and a colour', () => {
    for (const k of [
      'alert',
      'warning',
      'frozen',
      'offline',
      'normal',
    ] as const) {
      expect(NOW_LABEL[k]).toBeTruthy()
      expect(NOW_CLASS[k]).toBeTruthy()
    }
  })

  it('frozen is purple (a data problem), alert red, normal green', () => {
    expect(NOW_CLASS.frozen).toMatch(/purple/)
    expect(NOW_CLASS.alert).toMatch(/red/)
    expect(NOW_CLASS.normal).toMatch(/emerald/)
    expect(NOW_CLASS.warning).toMatch(/amber/)
  })

  it('only a breach earns a figure colour', () => {
    expect(bandClass('crit')).toMatch(/red/)
    expect(bandClass('warn')).toMatch(/amber/)
    expect(bandClass('ok')).toBe('text-foreground')
    expect(bandClass(null)).toBe('text-foreground')
  })
})

describe('calendar date conversion', () => {
  it('round-trips a plant-local day without shifting it', () => {
    for (const d of ['2026-11-11', '2026-01-01', '2026-12-31', '2028-02-29']) {
      const date = localDateToDate(d)
      expect(date).toBeDefined()
      expect(dateToLocalDate(date as Date)).toBe(d)
    }
  })

  it('builds local midnight, not UTC (no off-by-one west of Greenwich)', () => {
    const date = localDateToDate('2026-11-11') as Date
    expect(date.getFullYear()).toBe(2026)
    expect(date.getMonth()).toBe(10)
    expect(date.getDate()).toBe(11)
    expect(date.getHours()).toBe(0)
  })

  it('a malformed or impossible day is undefined', () => {
    expect(localDateToDate('garbage')).toBeUndefined()
    expect(localDateToDate('2026-02-31')).toBeUndefined()
    expect(localDateToDate('2026-13-01')).toBeUndefined()
  })
})

describe('sumKpis', () => {
  it('adds several workspaces’ KPIs into one; none is all zeros', () => {
    const k = (n: number) => ({
      watched: n,
      alerted: n,
      stillOpen: n,
      recovered: n,
      reachedCritical: n,
    })
    expect(sumKpis([k(1), k(2)])).toEqual(k(3))
    expect(sumKpis([])).toEqual(k(0))
  })
})
