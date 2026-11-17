import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'
import type { DataSourceHealthRow } from '@/lib/data-source-health'
import {
  OverviewDataSources,
  panelStatus,
  VISIBLE_SOURCE_ROWS,
} from '../overview-data-sources'

vi.mock('@/components/data-source/data-source-impact-dialog', () => ({
  DataSourceImpactDialog: ({ sourceId }: { sourceId: string | null }) =>
    sourceId ? <div data-testid="impact-dialog">{sourceId}</div> : null,
}))

const src = (over: Partial<DataSourceHealthRow>): DataSourceHealthRow => ({
  id: 's1',
  name: 'Plant PI',
  type: 'aveva',
  workspaceId: 'ws-1',
  health: 'CONNECTED',
  checkedAt: null,
  lastOkAt: null,
  fetchFailingModels: 0,
  ...over,
})

describe('panelStatus', () => {
  it('a data issue wins, as it does on the map', () => {
    expect(panelStatus(0, 1)).toEqual({ status: 'data', text: 'Data issue' })
    expect(panelStatus(5, 1).status).toBe('data')
  })

  it('otherwise the old two states, unchanged', () => {
    expect(panelStatus(2, 0)).toEqual({ status: 'abnormal', text: 'Abnormal' })
    expect(panelStatus(0, 0)).toEqual({
      status: 'normal',
      text: 'All Systems Normal',
    })
  })
})

describe('OverviewDataSources', () => {
  it('lists every source with its status in words, in the order given', () => {
    render(
      <OverviewDataSources
        sources={[
          src({ id: 'a', name: 'Plant PI', health: 'CONNECTION_FAILED' }),
          src({
            id: 'b',
            name: 'Lab SQL',
            health: 'FETCH_FAILED',
            fetchFailingModels: 2,
          }),
          src({ id: 'c', name: 'Old PI', health: 'NOT_MONITORED' }),
          src({ id: 'd', name: 'Hist PI', health: 'CONNECTED' }),
        ]}
      />,
    )

    expect(screen.getByText('2 not delivering')).toBeTruthy()
    const items = screen.getAllByRole('listitem')
    expect(items).toHaveLength(4)
    expect(within(items[0]!).getByText('Connection failed')).toBeTruthy()
    expect(within(items[1]!).getByText('Cannot fetch data')).toBeTruthy()
    expect(
      within(items[1]!).getByText("2 models can't read from it"),
    ).toBeTruthy()
    expect(within(items[2]!).getByText('Not monitored')).toBeTruthy()
    expect(within(items[2]!).getByText('No running model uses it')).toBeTruthy()
    expect(within(items[3]!).getByText('Connected')).toBeTruthy()
    expect(
      screen
        .getByRole('link', { name: /open data sources/i })
        .getAttribute('href'),
    ).toBe('/data-sources')
  })

  it('no problem chip when everything delivers', () => {
    render(<OverviewDataSources sources={[src({})]} />)
    expect(screen.queryByText(/not delivering/)).toBeNull()
    expect(screen.getByText('Connected')).toBeTruthy()
  })

  it('says so when there is nothing to check, and shows nothing until loaded', () => {
    const { container, rerender } = render(
      <OverviewDataSources sources={null} />,
    )
    expect(container.textContent).toBe('')
    rerender(<OverviewDataSources sources={[]} />)
    expect(screen.getByText('No live data source to check')).toBeTruthy()
    expect(screen.queryByRole('link')).toBeNull()
  })
})

describe('OverviewDataSources — two rows, the rest scroll', () => {
  const many = (n: number) =>
    Array.from({ length: n }, (_, i) =>
      src({ id: `s${i}`, name: `Source ${i}`, health: 'CONNECTED' }),
    )

  it('shows two rows at a time and scrolls the rest, saying so', () => {
    render(<OverviewDataSources sources={many(5)} />)
    const list = screen.getByRole('list', { name: /5 in this workspace/ })

    expect(VISIBLE_SOURCE_ROWS).toBe(2)
    // Every source is in the list (nothing dropped), in a box two rows tall.
    expect(within(list).getAllByRole('listitem')).toHaveLength(5)
    expect(list.className).toContain('max-h-24') // 2 × h-11 + gap = 96px
    expect(list.className).toContain('overflow-y-auto')
    expect(list.className).toContain('overscroll-contain')
    expect(list.getAttribute('data-scrollable')).toBe('true')
    // The keyboard can reach it, and the reader is told there is more.
    expect(list.getAttribute('tabindex')).toBe('0')
    expect(screen.getByText(/Showing 2 of 5/)).toBeTruthy()
  })

  it('rows are one fixed height, so "two rows" is the same with or without a detail line', () => {
    render(
      <OverviewDataSources
        sources={[
          src({ id: 'a', health: 'FETCH_FAILED', fetchFailingModels: 1 }),
          src({ id: 'b', health: 'CONNECTED' }),
          src({ id: 'c', health: 'CONNECTED' }),
        ]}
      />,
    )
    for (const item of screen.getAllByRole('listitem')) {
      expect(item.className).toContain('h-11')
      expect(item.className).toContain('snap-start')
    }
  })

  it('two sources or fewer: nothing to scroll, no hint, not focusable', () => {
    render(<OverviewDataSources sources={many(2)} />)
    const list = screen.getByRole('list')
    expect(list.getAttribute('data-scrollable')).toBe('false')
    expect(list.getAttribute('tabindex')).toBeNull()
    expect(screen.queryByText(/scroll for more/)).toBeNull()
  })
})

describe('OverviewDataSources — details', () => {
  it('a source’s name opens its tags and the models that use them', () => {
    render(
      <OverviewDataSources
        sources={[
          src({ id: 's1', name: 'Plant PI', health: 'FETCH_FAILED' }),
          src({ id: 's2', name: 'Lab SQL' }),
        ]}
      />,
    )
    expect(screen.queryByTestId('impact-dialog')).toBeNull()
    fireEvent.click(
      screen.getByRole('button', { name: /view tags and models for lab sql/i }),
    )
    expect(screen.getByTestId('impact-dialog').textContent).toBe('s2')
  })
})
