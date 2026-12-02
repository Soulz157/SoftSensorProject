import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { NotificationEventItem } from '@/types'
import type { UserNotificationItem } from '@/services/user-notification'
import type { ActivityItem } from '@/services/activity-feed'
import { TooltipProvider } from '@/components/ui/tooltip'

const hook = {
  unreadCount: 1,
  items: [] as NotificationEventItem[],
  loading: false,
  loadItems: vi.fn(),
  markAllRead: vi.fn(),
  dismiss: vi.fn(),
  clearAll: vi.fn(),
  muteModel: vi.fn(),
}
vi.mock('@/hooks/notifications/use-notifications', () => ({
  useNotifications: () => hook,
}))

const accountHook = {
  items: [] as UserNotificationItem[],
  unreadCount: 0,
  markAllRead: vi.fn(),
}
vi.mock('@/hooks/notifications/use-user-notifications', () => ({
  useUserNotifications: () => accountHook,
}))
const activityHook = {
  items: [] as ActivityItem[],
  unreadCount: 0,
  loadItems: vi.fn(),
  acknowledge: vi.fn(),
  clearLocal: vi.fn(),
  dismiss: vi.fn(),
}
vi.mock('@/hooks/notifications/use-activity-feed', () => ({
  useActivityFeed: () => activityHook,
}))
beforeEach(() => {
  activityHook.items = []
  activityHook.unreadCount = 0
  activityHook.loadItems = vi.fn().mockResolvedValue([])
  activityHook.acknowledge = vi.fn()
  activityHook.clearLocal = vi.fn()
  activityHook.dismiss = vi.fn()
})
vi.mock('next/link', () => ({
  default: ({
    children,
    href,
    ...rest
  }: {
    children: React.ReactNode
    href: string
  }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}))

import { NavbarNotifications } from '../navbar-notification'

const item: NotificationEventItem = {
  id: 'ev-1',
  modelId: 'm-1',
  modelName: 'Mock TM2',
  axis: 'MONITORING',
  kind: 'MONITORING_WARNING',
  severity: 'WARNING',
  fromStatus: 'normal',
  toStatus: 'warning',
  reason: null,
  createdAt: '2026-10-08T02:00:00.000Z',
  unread: true,
}

/** The deploy-failed event, with the alert's own fields (MODEL-SERVE-039). */
const deployFailed: NotificationEventItem = {
  ...item,
  id: 'ev-2',
  modelName: 'Lab Quality-1 Soft Sensor',
  axis: 'DEPLOY',
  kind: 'PREFLIGHT_FAILED',
  severity: 'CRITICAL',
  fromStatus: null,
  toStatus: null,
  createdAt: '2026-10-22T01:29:00.000Z',
  title: 'Lab Quality-1 Soft Sensor: deploy failed',
  workspaceName: 'Plant A',
  detailText: 'running -> error (deploy failed)',
  reasonText: 'PI returned no current reading for these mapped tags.',
  alertTimestamp: '22 Oct 2026 01:29 UTC',
}

async function open() {
  const user = userEvent.setup()
  render(
    <TooltipProvider>
      <NavbarNotifications />
    </TooltipProvider>,
  )
  await user.click(screen.getByRole('button'))
  return user
}

const expiring: UserNotificationItem = {
  id: 'un-1',
  kind: 'SUBSCRIPTION_EXPIRING',
  severity: 'WARNING',
  payload: {
    subscriptionId: 'sub-1',
    planName: 'PRO',
    endDate: '2026-11-17T00:00:00.000Z',
    daysLeft: 7,
  },
  read: false,
  createdAt: '2026-11-10T00:00:00.000Z',
}

describe('NavbarNotifications — account notices', () => {
  beforeEach(() => {
    hook.unreadCount = 1
    hook.items = [item]
    hook.loadItems = vi.fn().mockResolvedValue([item])
    hook.markAllRead = vi.fn()
    accountHook.items = [expiring]
    accountHook.unreadCount = 1
    accountHook.markAllRead = vi.fn()
  })

  it('shows the plan notice above the model alerts, linking to Plans & Billing', async () => {
    await open()
    const link = screen.getByRole('menuitem', {
      name: /Your PRO plan ends in 7 days/,
    })
    expect(link).toHaveAttribute('href', '/settings?tab=plans')
    expect(link).toHaveTextContent('Ends 2026-11-17')
    const rows = screen.getAllByRole('menuitem')
    expect(rows.indexOf(link)).toBeLessThan(
      rows.findIndex(r => /Mock TM2/.test(r.textContent ?? '')),
    )
  })

  it('counts both sources in the badge', () => {
    render(
      <TooltipProvider>
        <NavbarNotifications />
      </TooltipProvider>,
    )
    // 1 model event + 1 account notice.
    expect(screen.getByText('2')).toBeInTheDocument()
  })

  it('marks account notices read when the bell opens', async () => {
    await open()
    expect(accountHook.markAllRead).toHaveBeenCalledTimes(1)
  })

  it('does not call mark-read when there is nothing unread', async () => {
    accountHook.unreadCount = 0
    await open()
    expect(accountHook.markAllRead).not.toHaveBeenCalled()
  })

  it('words an expired plan and shows only the newest three notices', async () => {
    const expired: UserNotificationItem = {
      ...expiring,
      id: 'un-x',
      kind: 'SUBSCRIPTION_EXPIRED',
      severity: 'CRITICAL',
      payload: {
        planName: 'PRO',
        endDate: '2026-11-10T00:00:00.000Z',
        daysLeft: 0,
      },
    }
    accountHook.items = [
      expired,
      { ...expiring, id: 'a' },
      { ...expiring, id: 'b' },
      { ...expiring, id: 'c' },
    ]
    await open()
    expect(
      screen.getByRole('menuitem', { name: /Your PRO plan has expired/ }),
    ).toHaveTextContent('Free plan limits')
    expect(
      screen.getAllByRole('menuitem', { name: /Your PRO plan/ }),
    ).toHaveLength(3)
  })

  it('says "Nothing new." only when both sources are empty', async () => {
    hook.items = []
    hook.loadItems = vi.fn().mockResolvedValue([])
    accountHook.items = []
    accountHook.unreadCount = 0
    await open()
    expect(screen.getByText('Nothing new.')).toBeInTheDocument()
  })

  it('does not say "Nothing new." when only an account notice is present', async () => {
    hook.items = []
    hook.loadItems = vi.fn().mockResolvedValue([])
    await open()
    expect(screen.queryByText('Nothing new.')).toBeNull()
    expect(
      screen.getByRole('menuitem', { name: /Your PRO plan ends in 7 days/ }),
    ).toBeInTheDocument()
  })
})

describe('NavbarNotifications', () => {
  beforeEach(() => {
    accountHook.items = []
    accountHook.unreadCount = 0
    accountHook.markAllRead = vi.fn()
    hook.items = [item]
    hook.loadItems = vi.fn().mockResolvedValue([item])
    for (const k of [
      'markAllRead',
      'dismiss',
      'clearAll',
      'muteModel',
    ] as const)
      hook[k] = vi.fn()
  })

  it('opening loads, then marks read only up to the newest event shown', async () => {
    await open()
    expect(hook.loadItems).toHaveBeenCalled()
    await vi.waitFor(() =>
      expect(hook.markAllRead).toHaveBeenCalledWith('2026-10-08T02:00:00.000Z'),
    )
  })

  it('X removes the row without muting the model', async () => {
    const user = await open()
    await user.click(
      screen.getByRole('menuitem', { name: 'Remove Mock TM2 notification' }),
    )
    expect(hook.dismiss).toHaveBeenCalledWith(item)
    expect(hook.muteModel).not.toHaveBeenCalled()
  })

  it('Clear all clears without muting', async () => {
    const user = await open()
    await user.click(screen.getByRole('menuitem', { name: 'Clear all' }))
    expect(hook.clearAll).toHaveBeenCalled()
    expect(hook.muteModel).not.toHaveBeenCalled()
  })

  it('Mute is only behind the ⋯ menu', async () => {
    const user = await open()
    expect(
      screen.queryByRole('menuitem', { name: /Mute this model/ }),
    ).toBeNull()
    // Keyboard path: focus ⋯, ArrowRight opens the sub-menu (focus moves
    // into it), Enter picks Mute.
    screen.getByRole('menuitem', { name: 'More actions for Mock TM2' }).focus()
    await user.keyboard('{ArrowRight}')
    const mute = await screen.findByRole('menuitem', {
      name: /Mute this model/,
    })
    await vi.waitFor(() => expect(mute).toHaveFocus())
    await user.keyboard('{Enter}')
    expect(hook.muteModel).toHaveBeenCalledWith('m-1')
  })

  it('no button is nested inside any menu item or the Open model link', async () => {
    const user = await open()
    await user.click(
      screen.getByRole('menuitem', { name: /Mock TM2 · Monitoring: Warning/ }),
    )
    const link = screen.getByRole('menuitem', { name: /Open model/ })
    expect(link.tagName).toBe('A')
    expect(link.querySelector('button')).toBeNull()
    for (const row of screen.getAllByRole('menuitem'))
      expect(row.querySelector('button')).toBeNull()
  })

  it('Clear all is hidden when the bell is empty', async () => {
    hook.items = []
    hook.loadItems = vi.fn().mockResolvedValue([])
    await open()
    expect(screen.queryByRole('menuitem', { name: 'Clear all' })).toBeNull()
    expect(hook.markAllRead).not.toHaveBeenCalled()
  })
})

describe("NavbarNotifications — the alert's format (MODEL-SERVE-039)", () => {
  beforeEach(() => {
    hook.items = [deployFailed, item]
    hook.loadItems = vi.fn().mockResolvedValue([deployFailed, item])
    for (const k of [
      'markAllRead',
      'dismiss',
      'clearAll',
      'muteModel',
    ] as const)
      hook[k] = vi.fn()
  })

  it('collapsed: the headline, a severity label and the one-line why — no extra fields', async () => {
    await open()
    const toggle = screen.getByRole('menuitem', {
      name: /Lab Quality-1 Soft Sensor: deploy failed/,
    })
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect(within(toggle).getByText('Critical')).toBeInTheDocument()
    expect(
      within(toggle).getByText('running -> error (deploy failed)'),
    ).toBeInTheDocument()
    expect(screen.queryByText('Workspace')).toBeNull()
    expect(screen.queryByRole('menuitem', { name: /Open model/ })).toBeNull()
  })

  it('a row without alert fields still reads: model · event, severity, what it came from', async () => {
    await open()
    const toggle = screen.getByRole('menuitem', {
      name: /Mock TM2 · Monitoring: Warning/,
    })
    expect(within(toggle).getByText('Warning')).toBeInTheDocument()
    expect(within(toggle).getByText('Was normal')).toBeInTheDocument()
  })

  it('lists open problems under "Needs attention"', async () => {
    await open()
    const attention = screen.getByRole('region', { name: 'Needs attention' })
    expect(
      within(attention).getByRole('menuitem', {
        name: /Lab Quality-1 Soft Sensor: deploy failed/,
      }),
    ).toBeInTheDocument()
  })

  it('clicking a row opens it in place: Workspace, Detail, Reason, UTC time, Open model', async () => {
    const user = await open()
    await user.click(
      screen.getByRole('menuitem', {
        name: /Lab Quality-1 Soft Sensor: deploy failed/,
      }),
    )
    // The bell stays open, and the row now reports expanded.
    const toggle = screen.getByRole('menuitem', {
      name: /Lab Quality-1 Soft Sensor: deploy failed/,
    })
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByText('Workspace')).toBeInTheDocument()
    expect(screen.getByText('Plant A')).toBeInTheDocument()
    expect(screen.getByText('Detail')).toBeInTheDocument()
    expect(screen.getByText('Reason')).toBeInTheDocument()
    expect(
      screen.getByText(/PI returned no current reading/),
    ).toBeInTheDocument()
    expect(screen.getByText(/22 Oct 2026 01:29 UTC/)).toBeInTheDocument()
    expect(
      screen.getByRole('menuitem', { name: /Open model/ }),
    ).toHaveAttribute('href', '/models/m-1?tab=monitoring')
  })

  it('a Reason with a tag list shows the sentence, then one chip per tag — not a comma sentence', async () => {
    const tags = [
      'AI001A2.PV',
      'FI001.PV',
      'Reflux_ratio_per_total_feed_of_Quench_oil_tower',
    ]
    hook.items = [
      {
        ...deployFailed,
        reasonText: [
          "PI is reachable but returned no current reading for any of this model's 3 feature column(s):",
          ...tags.map(t => `• ${t}`),
          'Check the mapping.',
        ].join('\n'),
      },
    ]
    const user = await open()
    await user.click(
      screen.getByRole('menuitem', {
        name: /Lab Quality-1 Soft Sensor: deploy failed/,
      }),
    )
    expect(
      screen.getByText(/returned no current reading for any of this model/),
    ).toBeInTheDocument()
    const list = screen.getByRole('list', { name: 'Reason: 3 tags' })
    expect(
      within(list)
        .getAllByRole('listitem')
        .map(li => li.textContent),
    ).toEqual(tags)
    // What follows the list stays visible under it.
    expect(screen.getByText('Check the mapping.')).toBeInTheDocument()
    // No leftover bullet glyphs in the sentence.
    expect(screen.queryByText(/•/)).toBeNull()
  })

  it('a plain Reason is unchanged: no chips', async () => {
    const user = await open()
    await user.click(
      screen.getByRole('menuitem', {
        name: /Lab Quality-1 Soft Sensor: deploy failed/,
      }),
    )
    expect(screen.queryByRole('list', { name: /Reason/ })).toBeNull()
  })

  it('clicking again folds it back, and other rows stay folded', async () => {
    const user = await open()
    const name = /Lab Quality-1 Soft Sensor: deploy failed/
    await user.click(screen.getByRole('menuitem', { name }))
    expect(screen.getAllByText('Workspace')).toHaveLength(1)
    await user.click(screen.getByRole('menuitem', { name }))
    expect(screen.queryByText('Workspace')).toBeNull()
    expect(screen.getByRole('menuitem', { name })).toHaveAttribute(
      'aria-expanded',
      'false',
    )
  })

  it('Remove and Mute on the new row act on that event', async () => {
    const user = await open()
    await user.click(
      screen.getByRole('menuitem', {
        name: 'Remove Lab Quality-1 Soft Sensor notification',
      }),
    )
    expect(hook.dismiss).toHaveBeenCalledWith(deployFailed)
    expect(hook.muteModel).not.toHaveBeenCalled()
  })
})

const added: ActivityItem = {
  id: 'ac-1',
  kind: 'ADDED_TO_WORKSPACE',
  audience: 'ACCOUNT',
  headline: 'Ada Lovelace added you to “Olefins Unit” as Staff',
  href: '/plants/ws-1',
  workspaceName: 'Olefins Unit',
  createdAt: '2026-10-30T00:00:00.000Z',
  unread: true,
}
const deletedWs: ActivityItem = {
  id: 'ac-2',
  kind: 'WORKSPACE_DELETED',
  audience: 'ADMIN',
  headline: 'Ada Lovelace deleted the workspace “Old Unit”',
  href: null,
  workspaceName: 'Old Unit',
  createdAt: '2026-10-29T00:00:00.000Z',
  unread: false,
}

/** The row itself, not its Remove button (whose label repeats the text). */
function mainRow(text: RegExp) {
  const row = screen
    .getAllByRole('menuitem')
    .find(
      r =>
        text.test(r.textContent ?? '') &&
        !(r.getAttribute('aria-label') ?? '').startsWith('Remove'),
    )
  if (!row) throw new Error(`no row matching ${text}`)
  return row
}

describe('NavbarNotifications — platform activity', () => {
  beforeEach(() => {
    accountHook.items = []
    accountHook.unreadCount = 0
    accountHook.markAllRead = vi.fn()
    hook.unreadCount = 0
    hook.items = []
    hook.loadItems = vi.fn().mockResolvedValue([])
    for (const k of [
      'markAllRead',
      'dismiss',
      'clearAll',
      'muteModel',
    ] as const)
      hook[k] = vi.fn()
  })

  it('lists platform events under Activity, linking where there is somewhere to go', async () => {
    activityHook.items = [added, deletedWs]
    await open()
    expect(screen.getByRole('region', { name: 'Activity' })).toBeInTheDocument()
    const link = mainRow(/added you to “Olefins Unit” as Staff/)
    expect(link).toHaveAttribute('href', '/plants/ws-1')
    // A deleted workspace has nowhere to open: a row, not a link.
    const gone = mainRow(/deleted the workspace “Old Unit”/)
    expect(gone.tagName).not.toBe('A')
  })

  it('the daily summary row opens that day on the workspace Alerts page', async () => {
    activityHook.items = [
      {
        id: 'ac-3',
        kind: 'DAILY_SUMMARY',
        audience: 'WORKSPACE',
        headline:
          'Daily summary · Olefins Unit: 3 of 12 models alerted, 1 still open',
        href: '/workspaces/ws-1/alerts?tab=daily&date=2026-11-11',
        workspaceName: 'Olefins Unit',
        createdAt: '2026-11-11T01:15:00.000Z',
        unread: true,
      },
    ]
    await open()
    expect(mainRow(/3 of 12 models alerted, 1 still open/)).toHaveAttribute(
      'href',
      '/workspaces/ws-1/alerts?tab=daily&date=2026-11-11',
    )
  })

  it('an admin sees which events are platform-wide', async () => {
    activityHook.items = [added, deletedWs]
    await open()
    expect(screen.getAllByText('Admin')).toHaveLength(1)
    expect(
      within(mainRow(/deleted the workspace/)).getByText('Admin'),
    ).toBeInTheDocument()
  })

  it('counts every source in the badge', () => {
    hook.unreadCount = 1
    accountHook.unreadCount = 1
    activityHook.unreadCount = 3
    render(
      <TooltipProvider>
        <NavbarNotifications />
      </TooltipProvider>,
    )
    expect(screen.getByText('5')).toBeInTheDocument()
  })

  it('interleaves platform and model lifecycle events newest first under one Activity', async () => {
    const retrained: NotificationEventItem = {
      ...item,
      id: 'ev-9',
      modelName: 'Soft Sensor C',
      axis: 'DEPLOY',
      kind: 'RETRAIN_SUCCEEDED',
      severity: 'INFO',
      createdAt: '2026-10-31T00:00:00.000Z',
    }
    hook.items = [retrained]
    hook.loadItems = vi.fn().mockResolvedValue([retrained])
    activityHook.items = [added]
    await open()
    const section = screen.getByRole('region', { name: 'Activity' })
    const rows = within(section).getAllByRole('menuitem')
    const text = rows.map(r => r.textContent ?? '')
    expect(text.findIndex(t => /Soft Sensor C/.test(t))).toBeLessThan(
      text.findIndex(t => /added you/.test(t)),
    )
  })

  it('opening marks read up to the newest event in EITHER list, once', async () => {
    const older: NotificationEventItem = {
      ...item,
      createdAt: '2026-10-08T02:00:00.000Z',
    }
    hook.items = [older]
    hook.loadItems = vi.fn().mockResolvedValue([older])
    activityHook.items = [added]
    activityHook.loadItems = vi.fn().mockResolvedValue([added])
    await open()
    await vi.waitFor(() =>
      // The platform event (10-30) is newer than the model one (10-08).
      expect(hook.markAllRead).toHaveBeenCalledWith('2026-10-30T00:00:00.000Z'),
    )
    expect(hook.markAllRead).toHaveBeenCalledTimes(1)
    expect(activityHook.acknowledge).toHaveBeenCalledTimes(1)
  })

  it('with only platform events, opening still marks them read', async () => {
    activityHook.items = [added]
    activityHook.loadItems = vi.fn().mockResolvedValue([added])
    await open()
    await vi.waitFor(() =>
      expect(hook.markAllRead).toHaveBeenCalledWith('2026-10-30T00:00:00.000Z'),
    )
  })

  it('Clear all shows for platform events alone, and clears up to the newest across both', async () => {
    activityHook.items = [added]
    const user = await open()
    await user.click(screen.getByRole('menuitem', { name: 'Clear all' }))
    expect(hook.clearAll).toHaveBeenCalledWith('2026-10-30T00:00:00.000Z')
    expect(activityHook.clearLocal).toHaveBeenCalledTimes(1)
  })

  it('X removes the platform row', async () => {
    activityHook.items = [added]
    const user = await open()
    await user.click(
      screen.getByRole('menuitem', { name: /Remove notification: Ada/ }),
    )
    expect(activityHook.dismiss).toHaveBeenCalledWith(added)
    expect(hook.dismiss).not.toHaveBeenCalled()
  })

  it('says "Nothing new." only when every source is empty', async () => {
    await open()
    expect(screen.getByText('Nothing new.')).toBeInTheDocument()
    expect(screen.queryByRole('menuitem', { name: 'Clear all' })).toBeNull()
  })

  it('does not say "Nothing new." when only platform activity is present', async () => {
    activityHook.items = [added]
    await open()
    expect(screen.queryByText('Nothing new.')).toBeNull()
  })

  it('no button is nested inside any platform row', async () => {
    activityHook.items = [added, deletedWs]
    await open()
    for (const row of screen.getAllByRole('menuitem'))
      expect(row.querySelector('button')).toBeNull()
  })
})
