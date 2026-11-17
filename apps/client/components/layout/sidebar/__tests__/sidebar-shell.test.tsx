import { describe, expect, it, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createStore, Provider } from 'jotai'
import type { SidebarLogic } from '@/hooks/layout/use-sidebar'
import { globalSearchOpenAtom } from '@/store/workspace'
import { SidebarWorkspaces } from '../components/sidebar-workspace'
import { SidebarSearch } from '../components/sidebar-search'
import { HELP_HREF, SidebarHelp } from '../components/sidebar-help'

const ws = (id: string, name: string, over: Record<string, unknown> = {}) => ({
  id,
  name,
  ownerId: 'u',
  createdAt: '2026-11-01T00:00:00.000Z',
  updatedAt: '2026-11-01T00:00:00.000Z',
  _count: { members: 1, models: 1 },
  status: 'normal',
  ...over,
})

function logic(over: Partial<SidebarLogic> = {}): SidebarLogic {
  return {
    pathname: '/overview',
    workspaces: [
      ws('a', 'Olefins Unit', { status: 'alarm', alarmCount: 2 }),
      ws('b', 'Aromatics'),
      ws('c', 'Polymer Unit'),
      ws('d', 'Utilities'),
      ws('e', 'Tank Farm'),
      ws('f', 'Pilot Plant'),
    ],
    abnormalModelsByWorkspace: { d: 1 },
    dataIssuesByWorkspace: {},
    alertingWorkspaces: 2,
    expandedWorkspace: null,
    toggleWorkspace: vi.fn(),
    ...over,
  } as unknown as SidebarLogic
}

const renderSection = (l: SidebarLogic) =>
  render(
    <SidebarWorkspaces
      isCollapsed={false}
      logic={l}
      onClose={() => {}}
      onCreateWorkspace={() => {}}
    />,
  )

describe('SidebarWorkspaces', () => {
  it('says how many workspaces are in alarm and marks them', () => {
    renderSection(logic())
    expect(screen.getByText('2 Alerts')).toBeTruthy()
    const list = screen.getByRole('list', { name: 'Workspaces' })
    const rows = within(list).getAllByRole('listitem')
    expect(rows).toHaveLength(6)
    expect(within(rows[0]!).getByText('in alarm')).toBeTruthy()
    expect(within(rows[3]!).getByText('in alarm')).toBeTruthy()
    expect(within(rows[1]!).queryByText('in alarm')).toBeNull()
  })

  it('shows four rows at once and scrolls the rest', () => {
    renderSection(logic())
    const list = screen.getByRole('list', { name: 'Workspaces' })
    expect(list.style.maxHeight).toBe('176px')
    expect(list.className).toContain('overflow-y-auto')
  })

  it('the chevron drops the three workspace links down', async () => {
    const toggle = vi.fn()
    const { rerender } = renderSection(logic({ toggleWorkspace: toggle }))
    await userEvent.click(
      screen.getByRole('button', { name: 'Show Olefins Unit links' }),
    )
    expect(toggle).toHaveBeenCalledWith('a')

    rerender(
      <SidebarWorkspaces
        isCollapsed={false}
        logic={logic({ expandedWorkspace: 'a' })}
        onClose={() => {}}
        onCreateWorkspace={() => {}}
      />,
    )
    const links = ['Data Management', 'Alerts', 'Workspace Settings'].map(
      name => screen.getByRole('link', { name: new RegExp(`^${name}`) }),
    )
    expect(links.map(l => l.getAttribute('href'))).toEqual([
      '/analytics/a',
      '/workspaces/a/alerts',
      '/workspaces/a/settings',
    ])
    // Equipment alerts on the Alerts link.
    expect(links[1]!.textContent).toContain('2')
  })

  it('the Alerts link also counts the workspace’s failing data sources', () => {
    renderSection(
      logic({
        expandedWorkspace: 'a',
        dataIssuesByWorkspace: { a: 1 },
      } as Partial<SidebarLogic>),
    )
    // 2 equipment rows + 1 data source.
    expect(screen.getByRole('link', { name: /^Alerts/ }).textContent).toContain(
      '3',
    )
  })

  it('no chip when nothing is in alarm', () => {
    renderSection(logic({ alertingWorkspaces: 0 }))
    expect(screen.queryByText(/^\d+ Alerts?$/)).toBeNull()
  })
})

describe('SidebarSearch', () => {
  it('opens the app-wide search palette', async () => {
    const store = createStore()
    render(
      <Provider store={store}>
        <SidebarSearch isCollapsed={false} />
      </Provider>,
    )
    await userEvent.click(
      screen.getByRole('button', { name: /Search workspaces/ }),
    )
    expect(store.get(globalSearchOpenAtom)).toBe(true)
  })

  it('collapsed, it is an icon button with a name', () => {
    render(
      <Provider store={createStore()}>
        <SidebarSearch isCollapsed />
      </Provider>,
    )
    expect(screen.getByRole('button', { name: 'Search' })).toBeTruthy()
  })

  it('never shrinks: with several nav dropdowns open the sidebar scrolls, the search bar is not squeezed', () => {
    const { unmount } = render(
      <Provider store={createStore()}>
        <SidebarSearch isCollapsed={false} />
      </Provider>,
    )
    expect(
      screen.getByRole('button', { name: /Search workspaces/ }).className,
    ).toMatch(/\bshrink-0\b/)
    unmount()
    render(
      <Provider store={createStore()}>
        <SidebarSearch isCollapsed />
      </Provider>,
    )
    expect(screen.getByRole('button', { name: 'Search' }).className).toMatch(
      /\bshrink-0\b/,
    )
  })
})

describe('SidebarHelp', () => {
  it('is the way into Help, opened on the FAQ', () => {
    render(
      <SidebarHelp
        isCollapsed={false}
        pathname="/overview"
        onClose={() => {}}
      />,
    )
    const link = screen.getByRole('link', { name: 'Help & FAQ' })
    expect(link.getAttribute('href')).toBe('/help?section=faq')
    expect(HELP_HREF).toBe('/help?section=faq')
    expect(link.getAttribute('aria-current')).toBeNull()
  })

  it('is marked current anywhere under /help', () => {
    render(
      <SidebarHelp isCollapsed={false} pathname="/help" onClose={() => {}} />,
    )
    expect(
      screen
        .getByRole('link', { name: 'Help & FAQ' })
        .getAttribute('aria-current'),
    ).toBe('page')
  })

  it('collapsed, it is an icon with the same accessible name', () => {
    render(<SidebarHelp isCollapsed pathname="/overview" onClose={() => {}} />)
    const link = screen.getByRole('link', { name: 'Help & FAQ' })
    expect(link.getAttribute('title')).toBe('Help & FAQ')
    expect(link.textContent).toBe('')
  })
})
