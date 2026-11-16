import { describe, expect, it } from 'vitest'
import {
  alertingWorkspaceCount,
  isWorkspaceInAlarm,
  workspaceEquipmentAlertCount,
  workspaceIdFromPath,
} from '../sidebar-workspaces'
import { navbarCrumbs } from '../navbar-breadcrumb'

const workspaces = [
  { id: 'ws-1', name: 'Olefins Unit', status: 'alarm' },
  { id: 'ws-2', name: 'Aromatics', status: 'normal' },
  { id: 'ws-3', name: 'Utilities', status: 'warning' },
]

describe('workspaceIdFromPath', () => {
  it.each([
    ['/plants/ws-1', 'ws-1'],
    ['/plants/ws-1/', 'ws-1'],
    ['/analytics/ws-2', 'ws-2'],
    ['/workspaces/ws-3/settings', 'ws-3'],
    ['/workspaces/ws-3', 'ws-3'],
    ['/workspaces', null],
    ['/models/m-1', null],
  ])('%s → %s', (path, id) => {
    expect(workspaceIdFromPath(path)).toBe(id)
  })
})

describe('workspace alarm rules', () => {
  it('equipment in alarm or an abnormal model makes the dot red', () => {
    expect(isWorkspaceInAlarm(workspaces[0]!, {})).toBe(true)
    expect(isWorkspaceInAlarm(workspaces[1]!, {})).toBe(false)
    expect(isWorkspaceInAlarm(workspaces[1]!, { 'ws-2': 1 })).toBe(true)
  })

  it('equipment in warning counts too (toBinaryStatus: alarm or warning)', () => {
    expect(isWorkspaceInAlarm(workspaces[2]!, {})).toBe(true)
    expect(isWorkspaceInAlarm({ id: 'x', status: 'offline' }, {})).toBe(false)
  })

  it('counts workspaces for the "N Alerts" chip', () => {
    expect(alertingWorkspaceCount(workspaces, {})).toBe(2)
    expect(alertingWorkspaceCount(workspaces, { 'ws-2': 2 })).toBe(3)
    expect(alertingWorkspaceCount([], {})).toBe(0)
  })

  it('counts alert, warning and offline equipment for the Alerts link', () => {
    expect(
      workspaceEquipmentAlertCount({
        alarmCount: 1,
        warningCount: 2,
        offlineCount: 1,
      }),
    ).toBe(4)
    expect(workspaceEquipmentAlertCount({})).toBe(0)
  })
})

describe('navbarCrumbs', () => {
  it('names the workspace and the page, current page not linked', () => {
    expect(navbarCrumbs('/analytics/ws-1', workspaces)).toEqual([
      { label: 'Olefins Unit', href: '/plants/ws-1' },
      { label: 'Data Management' },
    ])
    expect(navbarCrumbs('/workspaces/ws-2/settings', workspaces)).toEqual([
      { label: 'Aromatics', href: '/plants/ws-2' },
      { label: 'Settings' },
    ])
  })

  it('a route without a workspace shows its section only', () => {
    expect(navbarCrumbs('/models/create', workspaces)).toEqual([
      { label: 'Models', href: '/models/views' },
      { label: 'Create Model' },
    ])
    expect(navbarCrumbs('/models/abc-123', workspaces)).toEqual([
      { label: 'Models', href: '/models/views' },
      { label: 'Model' },
    ])
    expect(navbarCrumbs('/datasets', workspaces)).toEqual([
      { label: 'Data Studio' },
      { label: 'Local Datasets' },
    ])
  })

  it('an unknown workspace id is dropped, not shown as an id', () => {
    expect(navbarCrumbs('/plants/missing', workspaces)).toEqual([
      { label: 'Overview' },
    ])
  })

  it('an unknown route has no crumbs', () => {
    expect(navbarCrumbs('/somewhere-else', workspaces)).toEqual([])
  })
})
