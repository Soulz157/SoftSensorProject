import { describe, expect, it } from 'vitest'
import {
  barHeights,
  coverageText,
  hasFilters,
  isSummaryTab,
  pageCount,
  parseSummaryParams,
  patchQuery,
  summaryHref,
  yearsOf,
} from './summary-period'

describe('parseSummaryParams — the URL as a Summary query', () => {
  it('defaults: the latest day, everything, still-open first, page 1', () => {
    expect(parseSummaryParams({})).toEqual({
      period: 'day',
      anchor: undefined,
      status: 'all',
      q: undefined,
      sort: 'open',
      page: 1,
      modelIds: [],
      workspaceIds: [],
    })
  })

  it('reads every parameter', () => {
    expect(
      parseSummaryParams({
        period: 'month',
        anchor: '2026-11-05',
        status: 'critical',
        q: '  boiler ',
        sort: 'alerts',
        page: '3',
        modelIds: 'm1,m2',
        workspaceIds: ['w1'],
      }),
    ).toEqual({
      period: 'month',
      anchor: '2026-11-05',
      status: 'critical',
      q: 'boiler',
      sort: 'alerts',
      page: 3,
      modelIds: ['m1', 'm2'],
      workspaceIds: ['w1'],
    })
  })

  it('an older Bell link (?date=) is a day anchored there', () => {
    expect(parseSummaryParams({ date: '2026-11-11' })).toMatchObject({
      period: 'day',
      anchor: '2026-11-11',
    })
  })

  it('anything malformed falls back instead of failing the page', () => {
    expect(
      parseSummaryParams({
        period: 'decade',
        anchor: '11/11/2026',
        status: 'nope',
        sort: 'random',
        page: '-2',
      }),
    ).toMatchObject({
      period: 'day',
      anchor: undefined,
      status: 'all',
      sort: 'open',
      page: 1,
    })
  })

  it('the Summary tab is `summary`, or the older `daily`', () => {
    expect(isSummaryTab('summary')).toBe(true)
    expect(isSummaryTab('daily')).toBe(true)
    expect(isSummaryTab('live')).toBe(false)
    expect(isSummaryTab(undefined)).toBe(false)
  })
})

describe('summaryHref', () => {
  it('leaves defaults out, so a plain link stays short', () => {
    expect(summaryHref('/alerts', parseSummaryParams({}))).toBe(
      '/alerts?tab=summary',
    )
  })

  it('carries period, anchor and filters, and round-trips', () => {
    const q = parseSummaryParams({
      period: 'week',
      anchor: '2026-11-16',
      status: 'open',
      q: 'dryer',
      sort: 'name',
      page: '2',
      modelIds: 'a,b',
    })
    const href = summaryHref('/workspaces/w/alerts', q)
    expect(href).toBe(
      '/workspaces/w/alerts?tab=summary&period=week&anchor=2026-11-16&status=open&q=dryer&sort=name&page=2&modelIds=a%2Cb',
    )
    const params = Object.fromEntries(new URL(href, 'http://x').searchParams)
    expect(parseSummaryParams(params)).toEqual(q)
  })
})

describe('patchQuery', () => {
  const q = parseSummaryParams({ page: '4', status: 'open' })
  it('a new period, anchor or filter starts again on page 1', () => {
    expect(patchQuery(q, { period: 'month' }).page).toBe(1)
    expect(patchQuery(q, { modelIds: ['m'] }).page).toBe(1)
    expect(patchQuery(q, { anchor: '2026-01-01' })).toMatchObject({
      page: 1,
      status: 'open',
    })
  })
  it('turning the page keeps everything else', () => {
    expect(patchQuery(q, { page: 5 })).toMatchObject({
      page: 5,
      status: 'open',
    })
  })
})

describe('small helpers', () => {
  it('hasFilters: only what narrows or reorders the rows', () => {
    expect(hasFilters(parseSummaryParams({ period: 'year' }))).toBe(false)
    expect(hasFilters(parseSummaryParams({ q: 'x' }))).toBe(true)
    expect(hasFilters(parseSummaryParams({ modelIds: 'm' }))).toBe(true)
    expect(hasFilters(parseSummaryParams({ sort: 'name' }))).toBe(true)
  })

  it('coverageText: only when days are missing', () => {
    expect(coverageText({ daysWithData: 12, days: 30 })).toBe(
      'Data for 12 of 30 days',
    )
    expect(coverageText({ daysWithData: 7, days: 7 })).toBeNull()
    expect(coverageText({ daysWithData: 0, days: 0 })).toBeNull()
  })

  it('barHeights scale to the tallest; all zero stays zero', () => {
    expect(barHeights([0, 2, 4])).toEqual([0, 0.5, 1])
    expect(barHeights([0, 0])).toEqual([0, 0])
  })

  it('pageCount is at least one', () => {
    expect(pageCount(0, 25)).toBe(1)
    expect(pageCount(26, 25)).toBe(2)
  })

  it('yearsOf: years with data, newest first, always the one shown', () => {
    expect(yearsOf(['2026-01-02', '2025-12-31', '2026-03-01'], 2027)).toEqual([
      2027, 2026, 2025,
    ])
  })
})
