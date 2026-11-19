import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'
import type {
  DataSourceCheck,
  DataSourceImpact,
  ImpactTag,
} from '@/services/data-sources'
import type { DataSourceHealthRow } from '@/lib/data-source-health'

const state = vi.hoisted(() => ({
  impact: null as DataSourceImpact | null,
  loading: false,
  error: false,
  check: null as DataSourceCheck | null,
  checking: false,
  runCheck: vi.fn(),
  retry: vi.fn(),
  health: null as DataSourceHealthRow[] | null,
  mounts: 0,
  unmounts: 0,
}))
vi.mock('@/hooks/data-source/use-data-source-impact', async () => {
  const { useEffect } = await import('react')
  return {
    // Counts mounts, to prove closing really drops the hook's state.
    useDataSourceImpact: () => {
      useEffect(() => {
        state.mounts += 1
        return () => {
          state.unmounts += 1
        }
      }, [])
      return state
    },
  }
})
vi.mock('@/hooks/use-data-source-health', () => ({
  useDataSourceHealth: () => state.health,
}))

import { DataSourceImpactDialog } from '../data-source-impact-dialog'

const m = (id: string, name = `Model ${id}`, ws = 'Olefins Unit') => ({
  id,
  name,
  workspaceName: ws,
})
const tag = (over: Partial<ImpactTag>): ImpactTag => ({
  tag: 'Flow-10',
  running: [],
  trainedOn: [],
  hiddenRunning: 0,
  hiddenTrainedOn: 0,
  frozenIn: [],
  ...over,
})
const impact = (
  tags: ImpactTag[],
  over: Partial<DataSourceImpact> = {},
): DataSourceImpact => ({
  source: { id: 's1', name: 'Plant PI', type: 'aveva' },
  tags,
  runningWithoutTags: [],
  hiddenRunningWithoutTags: 0,
  totals: { tags: tags.length, runningModels: 2, trainedOnModels: 1 },
  ...over,
})

const open = () =>
  render(<DataSourceImpactDialog sourceId="s1" onOpenChange={vi.fn()} />)

describe('DataSourceImpactDialog', () => {
  beforeEach(() => {
    Object.assign(state, {
      impact: null,
      loading: false,
      error: false,
      check: null,
      checking: false,
      health: null,
      mounts: 0,
      unmounts: 0,
    })
    state.runCheck.mockReset()
    state.retry.mockReset()
  })

  it('renders nothing while closed', () => {
    render(<DataSourceImpactDialog sourceId={null} onOpenChange={vi.fn()} />)
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('shows a spinner while loading, and a retry when it fails', () => {
    state.loading = true
    const { unmount } = open()
    expect(screen.getByLabelText('Loading data source tags')).toBeTruthy()
    unmount()
    state.loading = false
    state.error = true
    open()
    screen.getByRole('button', { name: 'Try again' }).click()
    expect(state.retry).toHaveBeenCalled()
  })

  it('names the source, summarises it, and shows its verdict', () => {
    state.impact = impact([tag({ running: [m('a')] })])
    state.health = [
      {
        id: 's1',
        name: 'Plant PI',
        type: 'aveva',
        workspaceId: 'w1',
        health: 'FETCH_FAILED',
        checkedAt: null,
        lastOkAt: null,
        fetchFailingModels: 2,
      },
    ]
    open()
    expect(screen.getByText('Plant PI')).toBeTruthy()
    expect(
      screen.getByText('1 tag · 2 running models · 1 trained on'),
    ).toBeTruthy()
    expect(screen.getByText('Cannot fetch data')).toBeTruthy()
  })

  it('lists, per tag, the running and trained-on models as links to the model', () => {
    state.impact = impact([
      tag({
        running: [m('a', 'Soft Sensor C')],
        trainedOn: [m('c', 'Old Model')],
      }),
    ])
    open()
    expect(
      screen.getByRole('link', { name: 'Soft Sensor C' }).getAttribute('href'),
    ).toBe('/models/a')
    expect(
      screen.getByRole('link', { name: 'Old Model' }).getAttribute('href'),
    ).toBe('/models/c')
    expect(
      screen.getByText('1 running model hit now · 1 model at retrain'),
    ).toBeTruthy()
  })

  it('counts models in other workspaces without naming them', () => {
    state.impact = impact([
      tag({ running: [m('a')], hiddenRunning: 2, hiddenTrainedOn: 1 }),
    ])
    const { container } = open()
    expect(screen.getByText('+2 models in other workspaces')).toBeTruthy()
    expect(screen.getByText('+1 model in other workspaces')).toBeTruthy()
    expect(container.ownerDocument.body.textContent).not.toMatch(/Model x/)
  })

  it('past three names it says how many more', () => {
    state.impact = impact([
      tag({ running: ['a', 'b', 'c', 'd', 'e'].map(id => m(id)) }),
    ])
    open()
    expect(screen.getByText('+2 more')).toBeTruthy()
    expect(screen.getAllByRole('link')).toHaveLength(3)
  })

  it('shows frozen tags before any check, in purple words', () => {
    state.impact = impact([tag({ running: [m('a')], frozenIn: [m('a')] })])
    open()
    expect(screen.getByText('Frozen in 1 model')).toBeTruthy()
  })

  it('after a check: Good, Bad and Stale each read as what they are', () => {
    state.impact = impact([
      tag({ tag: 'Ok', running: [m('a')] }),
      tag({ tag: 'Dead', running: [m('a')] }),
      tag({ tag: 'Stuck', running: [m('a')] }),
    ])
    state.check = {
      checkedAt: '2026-11-17T08:00:00Z',
      staleAfterMinutes: 15,
      truncated: false,
      tags: [
        {
          tag: 'Ok',
          status: 'Good',
          value: 12.5,
          timestamp: '2026-11-17T07:59:00Z',
          stale: false,
        },
        {
          tag: 'Dead',
          status: 'Bad',
          value: null,
          timestamp: null,
          stale: false,
        },
        {
          tag: 'Stuck',
          status: 'Good',
          value: 3,
          timestamp: '2026-11-17T06:00:00Z',
          stale: true,
        },
      ],
    }
    open()
    // Ok, and Stuck (Good by PI's flag but not moving).
    expect(screen.getAllByText('Good')).toHaveLength(2)
    expect(screen.getByText('Bad')).toBeTruthy()
    expect(screen.getByText('Stale')).toBeTruthy()
    expect(
      screen.getByText(/a tag with no update for 15 min is stale/),
    ).toBeTruthy()
  })

  it('"Check tags now" runs the check for a PI source', () => {
    state.impact = impact([tag({ running: [m('a')] })])
    open()
    const btn = screen.getByRole('button', { name: /check tags now/i })
    expect((btn as HTMLButtonElement).disabled).toBe(false)
    btn.click()
    expect(state.runCheck).toHaveBeenCalled()
  })

  it('is disabled, with the reason, for a source that is not PI', () => {
    state.impact = impact([tag({ running: [m('a')] })], {
      source: { id: 's1', name: 'Lab SQL', type: 'sql' },
    })
    open()
    const btn = screen.getByRole('button', { name: /check tags now/i })
    expect((btn as HTMLButtonElement).disabled).toBe(true)
    expect(btn.getAttribute('title')).toMatch(/only available for PI/)
  })

  it('searches tags and models', () => {
    state.impact = impact([
      tag({ tag: 'Flow-10', running: [m('a', 'Soft Sensor C')] }),
      tag({ tag: 'Level-1', running: [m('b', 'Level Model')] }),
    ])
    open()
    fireEvent.change(screen.getByLabelText('Search tags and models'), {
      target: { value: 'level' },
    })
    expect(screen.queryByText('Flow-10')).toBeNull()
    expect(screen.getByText('Level-1')).toBeTruthy()
    fireEvent.change(screen.getByLabelText('Search tags and models'), {
      target: { value: 'zzz' },
    })
    expect(screen.getByText(/No tag or model matches/)).toBeTruthy()
  })

  it('"Problems first" moves a problem tag to the top', () => {
    state.impact = impact([
      tag({ tag: 'Calm', running: [m('a'), m('b')] }),
      tag({ tag: 'Frozen', running: [m('a')], frozenIn: [m('a')] }),
    ])
    open()
    const order = () =>
      within(screen.getByRole('table'))
        .getAllByRole('row')
        .slice(1)
        .map(r => r.textContent ?? '')
    expect(order()[0]).toMatch(/Calm/)
    fireEvent.click(screen.getByRole('button', { name: /problems first/i }))
    expect(order()[0]).toMatch(/Frozen/)
  })

  it('a source nothing uses says so', () => {
    state.impact = impact([], {
      totals: { tags: 0, runningModels: 0, trainedOnModels: 0 },
    })
    open()
    expect(screen.getByText('No model uses this source yet')).toBeTruthy()
    const btn = screen.getByRole('button', { name: /check tags now/i })
    expect((btn as HTMLButtonElement).disabled).toBe(true)
  })

  it('notes running models whose tags are not recorded', () => {
    state.impact = impact([tag({ running: [m('a')] })], {
      runningWithoutTags: [m('z')],
    })
    open()
    expect(
      screen.getByText(/1 running model reads this source but/),
    ).toBeTruthy()
  })
  it('prints WHEN the check ran, in plant time, not "just now"', () => {
    state.impact = impact([tag({ running: [m('a')] })])
    state.check = {
      checkedAt: '2026-11-17T08:00:00Z', // 15:00 Bangkok
      staleAfterMinutes: 60,
      truncated: false,
      tags: [],
    }
    open()
    expect(screen.getByText(/Checked 17 Nov 15:00 \(plant time\)/)).toBeTruthy()
    expect(screen.queryByText(/just now/)).toBeNull()
  })

  it('closing drops its state, so a check never survives a reopen', () => {
    state.impact = impact([tag({ running: [m('a')] })])
    const { rerender } = render(
      <DataSourceImpactDialog sourceId="s1" onOpenChange={vi.fn()} />,
    )
    expect(state.mounts).toBe(1)
    rerender(<DataSourceImpactDialog sourceId={null} onOpenChange={vi.fn()} />)
    expect(state.unmounts).toBe(1)
    expect(screen.queryByRole('dialog')).toBeNull()
    rerender(<DataSourceImpactDialog sourceId="s1" onOpenChange={vi.fn()} />)
    expect(state.mounts).toBe(2)
  })

  it('another source gets a fresh dialog, not the last one’s search', () => {
    state.impact = impact([tag({ running: [m('a')] })])
    const { rerender } = render(
      <DataSourceImpactDialog sourceId="s1" onOpenChange={vi.fn()} />,
    )
    fireEvent.change(screen.getByLabelText('Search tags and models'), {
      target: { value: 'zzz' },
    })
    rerender(<DataSourceImpactDialog sourceId="s2" onOpenChange={vi.fn()} />)
    expect(
      (screen.getByLabelText('Search tags and models') as HTMLInputElement)
        .value,
    ).toBe('')
  })
})
