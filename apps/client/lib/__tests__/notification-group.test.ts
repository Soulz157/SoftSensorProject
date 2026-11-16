import { describe, it, expect } from 'vitest'
import { groupNotifications } from '../notification-group'
import type { NotificationEventItem, NotificationSeverity } from '@/types'

const ev = (
  id: string,
  modelId: string,
  severity: NotificationSeverity,
  axis: NotificationEventItem['axis'] = 'MONITORING',
): NotificationEventItem => ({
  id,
  modelId,
  modelName: modelId,
  axis,
  kind: 'MONITORING_ALERT',
  severity,
  fromStatus: null,
  toStatus: null,
  reason: null,
  createdAt: '2026-11-11T00:00:00.000Z',
  unread: false,
})

const ids = (items: NotificationEventItem[]) => items.map(i => i.id)

describe('groupNotifications', () => {
  it('puts a model’s newest WARNING / CRITICAL event in attention', () => {
    const g = groupNotifications([
      ev('a', 'm1', 'CRITICAL'),
      ev('b', 'm2', 'WARNING'),
      ev('c', 'm3', 'INFO'),
    ])
    expect(ids(g.attention)).toEqual(['a', 'b'])
    expect(ids(g.activity)).toEqual(['c'])
  })

  it('drops an alert to activity once a newer event for that model exists', () => {
    // Newest first: m1 recovered (INFO) after it was critical.
    const g = groupNotifications([
      ev('recovered', 'm1', 'INFO'),
      ev('critical', 'm1', 'CRITICAL'),
    ])
    expect(g.attention).toEqual([])
    expect(ids(g.activity)).toEqual(['recovered', 'critical'])
  })

  it('keeps only the newest of repeated alerts for one model in attention', () => {
    const g = groupNotifications([
      ev('new', 'm1', 'CRITICAL'),
      ev('old', 'm1', 'WARNING'),
    ])
    expect(ids(g.attention)).toEqual(['new'])
    expect(ids(g.activity)).toEqual(['old'])
  })

  it('a newer retrain on another axis does not hide a still-critical model', () => {
    const g = groupNotifications([
      ev('retrained', 'm1', 'INFO', null),
      ev('critical', 'm1', 'CRITICAL', 'MONITORING'),
    ])
    expect(ids(g.attention)).toEqual(['critical'])
    expect(ids(g.activity)).toEqual(['retrained'])
  })

  it('retrain succeeded settles an earlier retrain failure', () => {
    const g = groupNotifications([
      ev('ok', 'm1', 'INFO', null),
      ev('failed', 'm1', 'WARNING', null),
    ])
    expect(g.attention).toEqual([])
  })

  it('handles an empty feed', () => {
    expect(groupNotifications([])).toEqual({ attention: [], activity: [] })
  })
})

describe('groupNotifications — MODEL-HEALTH-V2 handled problems', () => {
  it('moves an acknowledged or silenced problem to Activity', () => {
    const g = groupNotifications([
      {
        ...ev('a', 'm1', 'CRITICAL'),
        handled: { kind: 'ack', by: 'N. Engineer', until: null },
      },
      {
        ...ev('b', 'm2', 'WARNING'),
        handled: {
          kind: 'shelved',
          by: null,
          until: '2026-11-16T22:00:00.000Z',
        },
      },
      ev('c', 'm3', 'CRITICAL'),
    ])
    expect(ids(g.attention)).toEqual(['c'])
    expect(ids(g.activity)).toEqual(['a', 'b'])
  })
})
