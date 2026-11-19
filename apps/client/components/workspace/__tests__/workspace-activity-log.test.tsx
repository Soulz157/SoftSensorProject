import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'
import type {
  WorkspaceLogEntry,
  WorkspaceLogPage,
} from '@/services/workspace-log'

const h = vi.hoisted(() => ({
  state: {
    data: null as WorkspaceLogPage | null,
    loading: false,
    error: false,
    retry: vi.fn(),
    filters: {} as Record<string, string | undefined>,
    setFilters: vi.fn(),
    page: 1,
    setPage: vi.fn(),
  },
}))
vi.mock('@/hooks/workspace/use-workspace-logs', () => ({
  useWorkspaceLogs: () => h.state,
}))

import { WorkspaceActivityLog } from '../workspace-activity-log'

const entry = (
  id: string,
  over: Partial<WorkspaceLogEntry> = {},
): WorkspaceLogEntry => ({
  id,
  action: 'MEMBER_ROLE_CHANGED',
  category: 'MEMBERS',
  sentence: 'Ada Lovelace changed Bob Marley’s role from Viewer to Staff',
  actor: { id: 'u-ada', name: 'Ada Lovelace' },
  details: { target: 'Bob Marley', from: 'VIEWER', to: 'STAFF' },
  createdAt: '2026-11-17T08:00:00.000Z',
  ...over,
})

const pageOf = (
  items: WorkspaceLogEntry[],
  over: Partial<WorkspaceLogPage> = {},
): WorkspaceLogPage => ({
  items,
  total: items.length,
  page: 1,
  limit: 20,
  actors: [
    { id: 'u-ada', name: 'Ada Lovelace' },
    { id: 'u-bob', name: 'Bob Marley' },
  ],
  ...over,
})

const set = (over: Partial<typeof h.state>) => {
  h.state = {
    data: null,
    loading: false,
    error: false,
    retry: vi.fn(),
    filters: {},
    setFilters: vi.fn(),
    page: 1,
    setPage: vi.fn(),
    ...over,
  }
}

describe('WorkspaceActivityLog', () => {
  beforeEach(() => set({}))

  it('contains its screen-reader-only text (position: absolute) inside itself', () => {
    // Otherwise they anchor to the viewport, stretch the document on a long
    // page, and the whole app shell scrolls (sidebar ends mid-content).
    set({ data: pageOf([entry('a')]) })
    const { container } = render(<WorkspaceActivityLog workspaceId="ws1" />)
    const root = container.firstElementChild as HTMLElement
    expect(root.className).toMatch(/\brelative\b/)
    const srOnly = container.querySelectorAll('.sr-only')
    expect(srOnly.length).toBeGreaterThan(0)
    for (const el of srOnly) expect(root.contains(el)).toBe(true)
  })

  it('shows skeletons first, and a retry when the first load fails', () => {
    set({ loading: true })
    const { unmount } = render(<WorkspaceActivityLog workspaceId="ws1" />)
    expect(screen.getByLabelText('Loading activity log')).toBeTruthy()
    unmount()
    set({ error: true })
    render(<WorkspaceActivityLog workspaceId="ws1" />)
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(h.state.retry).toHaveBeenCalled()
  })

  it('lists who did what, with the category and the plant time', () => {
    set({
      data: pageOf([
        entry('a'),
        entry('b', {
          category: 'DATA',
          sentence: 'Ada created the dataset “D” (version 1)',
          action: 'DATASET_CREATED',
          details: {},
        }),
      ]),
    })
    render(<WorkspaceActivityLog workspaceId="ws1" />)
    expect(
      screen.getByText(
        'Ada Lovelace changed Bob Marley’s role from Viewer to Staff',
      ),
    ).toBeTruthy()
    expect(
      screen.getByText('Ada created the dataset “D” (version 1)'),
    ).toBeTruthy()
    // 08:00 UTC is 15:00 on the plant's clock.
    expect(screen.getAllByText('17 Nov 15:00')).toHaveLength(2)
    expect(screen.getByText('2 entries')).toBeTruthy()
  })

  it('a row with a before and after unfolds it; one without has nothing to open', () => {
    set({
      data: pageOf([
        entry('a'),
        entry('b', {
          action: 'DATASET_DELETED',
          category: 'DATA',
          sentence: 'Ada deleted the dataset “D”',
          details: { subject: 'D' },
        }),
      ]),
    })
    render(<WorkspaceActivityLog workspaceId="ws1" />)
    expect(
      screen.getAllByRole('button', { name: 'Show details' }),
    ).toHaveLength(1)
    expect(screen.queryByText('role')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Show details' }))
    const role = screen.getByText('role').closest('div') as HTMLElement
    expect(within(role).getByText('Viewer')).toBeTruthy()
    expect(within(role).getByText('Staff')).toBeTruthy()
    expect(
      screen
        .getByRole('button', { name: 'Hide details' })
        .getAttribute('aria-expanded'),
    ).toBe('true')
  })

  it('never shows an e-mail address', () => {
    set({ data: pageOf([entry('a')]) })
    const { container } = render(<WorkspaceActivityLog workspaceId="ws1" />)
    expect(container.textContent).not.toMatch(/@/)
  })

  it('the person filter offers everyone who has acted, and applies on change', () => {
    set({ data: pageOf([entry('a')]) })
    render(<WorkspaceActivityLog workspaceId="ws1" />)
    const select = screen.getByLabelText('Person') as HTMLSelectElement
    expect(Array.from(select.options).map(o => o.text)).toEqual([
      'Everyone',
      'Ada Lovelace',
      'Bob Marley',
    ])
    fireEvent.change(select, { target: { value: 'u-bob' } })
    expect(h.state.setFilters).toHaveBeenCalledWith({ userId: 'u-bob' })
  })

  it('category chips set and clear the category, and show which is on', () => {
    set({ data: pageOf([entry('a')]), filters: { category: 'MODELS' } })
    render(<WorkspaceActivityLog workspaceId="ws1" />)
    const group = screen.getByRole('group', { name: 'Category' })
    expect(
      within(group)
        .getByRole('button', { name: 'Models' })
        .getAttribute('aria-pressed'),
    ).toBe('true')
    expect(
      within(group)
        .getByRole('button', { name: 'All' })
        .getAttribute('aria-pressed'),
    ).toBe('false')
    fireEvent.click(within(group).getByRole('button', { name: 'Members' }))
    expect(h.state.setFilters).toHaveBeenCalledWith({ category: 'MEMBERS' })
    fireEvent.click(within(group).getByRole('button', { name: 'All' }))
    expect(h.state.setFilters).toHaveBeenLastCalledWith({ category: undefined })
  })

  it('Clear filters shows only while filtered, and clears everything', () => {
    set({ data: pageOf([entry('a')]) })
    const { unmount } = render(<WorkspaceActivityLog workspaceId="ws1" />)
    expect(screen.queryByRole('button', { name: /clear filters/i })).toBeNull()
    unmount()
    set({
      data: pageOf([entry('a')]),
      filters: { userId: 'u-ada', from: '2026-11-10' },
    })
    render(<WorkspaceActivityLog workspaceId="ws1" />)
    fireEvent.click(screen.getByRole('button', { name: /clear filters/i }))
    expect(h.state.setFilters).toHaveBeenCalledWith({})
  })

  it('the date button says the range it holds', () => {
    set({
      data: pageOf([entry('a')]),
      filters: { from: '2026-11-10', to: '2026-11-12' },
    })
    render(<WorkspaceActivityLog workspaceId="ws1" />)
    expect(
      screen.getByRole('button', {
        name: 'Date range: 10 Nov 2026 – 12 Nov 2026',
      }),
    ).toBeTruthy()
  })

  it('pages: Previous is off on page 1, Next is off on the last', () => {
    set({ data: pageOf([entry('a')], { total: 45 }), page: 1 })
    const { unmount } = render(<WorkspaceActivityLog workspaceId="ws1" />)
    expect(screen.getByText('Page 1 of 3')).toBeTruthy()
    expect(
      (
        screen.getByRole('button', {
          name: 'Previous page',
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: 'Next page' }))
    expect(h.state.setPage).toHaveBeenCalledWith(2)
    unmount()
    set({ data: pageOf([entry('a')], { total: 45 }), page: 3 })
    render(<WorkspaceActivityLog workspaceId="ws1" />)
    expect(
      (screen.getByRole('button', { name: 'Next page' }) as HTMLButtonElement)
        .disabled,
    ).toBe(true)
  })

  it('an empty log says so, and a filtered empty one says to widen the filters', () => {
    set({ data: pageOf([]) })
    const { unmount } = render(<WorkspaceActivityLog workspaceId="ws1" />)
    expect(screen.getByText('No activity yet')).toBeTruthy()
    unmount()
    set({ data: pageOf([]), filters: { category: 'DATA' } })
    render(<WorkspaceActivityLog workspaceId="ws1" />)
    expect(screen.getByText('No activity matches these filters')).toBeTruthy()
  })

  it('a failed page keeps the last one and says so', () => {
    set({ error: true, data: pageOf([entry('a')]) })
    render(<WorkspaceActivityLog workspaceId="ws1" />)
    expect(screen.getByRole('alert').textContent).toMatch(
      /showing the last one/,
    )
    expect(screen.getByText(/changed Bob Marley/)).toBeTruthy()
  })
})
