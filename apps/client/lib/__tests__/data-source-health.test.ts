import { describe, expect, it } from 'vitest'
import {
  DATA_HEALTH_META,
  dataSourceProblemsForWorkspace,
  dataIssueCountByWorkspace,
  dataSourceDetail,
  isDataSourceProblem,
  sourcesByWorkspace,
  type DataSourceHealthRow,
} from '../data-source-health'
import {
  alertingWorkspaceCount,
  isWorkspaceInAlarm,
  workspaceAlertLinkCount,
} from '../sidebar-workspaces'

const row = (over: Partial<DataSourceHealthRow>): DataSourceHealthRow => ({
  id: 's1',
  name: 'PI Server',
  type: 'aveva',
  workspaceId: 'ws-a',
  health: 'CONNECTED',
  checkedAt: '2026-11-16T00:00:00.000Z',
  lastOkAt: '2026-11-16T00:00:00.000Z',
  fetchFailingModels: 0,
  ...over,
})

describe('data source health', () => {
  it('only connection and fetch failures are problems', () => {
    expect(isDataSourceProblem('CONNECTION_FAILED')).toBe(true)
    expect(isDataSourceProblem('FETCH_FAILED')).toBe(true)
    expect(isDataSourceProblem('UNKNOWN')).toBe(false)
    expect(isDataSourceProblem('CONNECTED')).toBe(false)
  })

  it('counts problem sources per workspace, skipping healthy ones', () => {
    expect(
      dataIssueCountByWorkspace([
        row({ id: 's1', health: 'CONNECTION_FAILED' }),
        row({ id: 's2', health: 'FETCH_FAILED' }),
        row({ id: 's3', workspaceId: 'ws-b', health: 'CONNECTED' }),
        row({ id: 's4', workspaceId: 'ws-c', health: 'UNKNOWN' }),
      ]),
    ).toEqual({ 'ws-a': 2 })
  })

  it('groups by workspace with problems first, then by name', () => {
    const grouped = sourcesByWorkspace([
      row({ id: 's1', name: 'B ok', health: 'CONNECTED' }),
      row({ id: 's2', name: 'A ok', health: 'CONNECTED' }),
      row({ id: 's3', name: 'Z down', health: 'CONNECTION_FAILED' }),
      row({ id: 's4', name: 'Y unchecked', health: 'UNKNOWN' }),
    ])
    expect(grouped['ws-a']!.map(r => r.id)).toEqual(['s3', 's4', 's2', 's1'])
  })

  it('labels say what is wrong', () => {
    expect(DATA_HEALTH_META.CONNECTION_FAILED.label).toBe('Connection failed')
    expect(DATA_HEALTH_META.FETCH_FAILED.label).toBe('Cannot fetch data')
    expect(DATA_HEALTH_META.UNKNOWN.label).toBe('Not checked yet')
    expect(
      dataSourceDetail(row({ health: 'FETCH_FAILED', fetchFailingModels: 2 })),
    ).toBe("2 models can't read from it")
    expect(dataSourceDetail(row({ health: 'CONNECTION_FAILED' }))).toBeNull()
  })
})

describe('sidebar alarm rule with data issues', () => {
  const ws = { id: 'ws-a', status: 'normal' }

  it('a data issue alone turns the workspace red', () => {
    expect(isWorkspaceInAlarm(ws, {}, { 'ws-a': 1 })).toBe(true)
    expect(isWorkspaceInAlarm(ws, {}, {})).toBe(false)
    expect(isWorkspaceInAlarm(ws, {})).toBe(false)
  })

  it('counted once in the chip even with equipment alarms too', () => {
    expect(
      alertingWorkspaceCount(
        [{ id: 'ws-a', status: 'alarm' }, { id: 'ws-b' }, { id: 'ws-c' }],
        {},
        { 'ws-a': 1, 'ws-b': 2 },
      ),
    ).toBe(2)
  })
})

describe("a workspace's own alerts", () => {
  it("lists only that workspace's failing sources, worst first", () => {
    const rows = [
      row({ id: 'a', name: 'A fetch', health: 'FETCH_FAILED' }),
      row({ id: 'b', name: 'B ok', health: 'CONNECTED' }),
      row({ id: 'c', name: 'C down', health: 'CONNECTION_FAILED' }),
      row({ id: 'd', workspaceId: 'ws-b', health: 'CONNECTION_FAILED' }),
      row({ id: 'e', name: 'E new', health: 'UNKNOWN' }),
    ]
    expect(dataSourceProblemsForWorkspace(rows, 'ws-a').map(r => r.id)).toEqual(
      ['c', 'a'],
    )
    expect(dataSourceProblemsForWorkspace(rows, 'ws-none')).toEqual([])
  })

  it('the sidebar link counts equipment rows plus failing sources', () => {
    expect(workspaceAlertLinkCount({ alarmCount: 1, warningCount: 2 }, 1)).toBe(
      4,
    )
    expect(workspaceAlertLinkCount({}, 0)).toBe(0)
    expect(workspaceAlertLinkCount({}, 2)).toBe(2)
  })
})

describe('an idle source (no running model)', () => {
  it('is not a problem, sorts last, and says why', () => {
    expect(isDataSourceProblem('NOT_MONITORED')).toBe(false)
    expect(DATA_HEALTH_META.NOT_MONITORED.label).toBe('Not monitored')
    expect(dataSourceDetail(row({ health: 'NOT_MONITORED' }))).toBe(
      'No running model uses it',
    )
    const grouped = sourcesByWorkspace([
      row({ id: 'a', name: 'A idle', health: 'NOT_MONITORED' }),
      row({ id: 'b', name: 'B ok', health: 'CONNECTED' }),
      row({ id: 'c', name: 'C down', health: 'CONNECTION_FAILED' }),
    ])
    expect(grouped['ws-a']!.map(r => r.id)).toEqual(['c', 'b', 'a'])
  })

  it('neither paints the plant purple nor counts as an issue', () => {
    expect(
      dataIssueCountByWorkspace([row({ health: 'NOT_MONITORED' })]),
    ).toEqual({})
  })
})
