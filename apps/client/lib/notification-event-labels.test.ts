import { describe, expect, it } from 'vitest'
import {
  DEFAULT_ON_EVENTS,
  NOTIFICATION_EVENT_LABEL,
  notificationEventLabel,
} from './notification-event-labels'
import { groupKnownEvents } from './notification-event-groups'

describe('notificationEventLabel (MODEL-SERVE-022-T05)', () => {
  it('labels every known event kind', () => {
    expect(notificationEventLabel('MONITORING_ALERT')).toBe('Monitoring: Alert')
    expect(notificationEventLabel('RETRAIN_FAILED')).toBe('Retrain failed')
    expect(notificationEventLabel('MONITORING_DIGEST')).toBe(
      'Monitoring digest',
    )
  })

  it('falls back to the raw key for an unrecognised event — a server that ships a new kind must not render blank', () => {
    expect(notificationEventLabel('SOME_FUTURE_EVENT')).toBe(
      'SOME_FUTURE_EVENT',
    )
  })

  it('every DEFAULT_ON_EVENTS entry has a real label (no typo drifted the two lists apart)', () => {
    for (const event of DEFAULT_ON_EVENTS) {
      expect(NOTIFICATION_EVENT_LABEL[event]).toBeDefined()
    }
  })
})

describe('data source events', () => {
  const server = [
    'MONITORING_ALERT',
    'DAILY_SUMMARY',
    'DATA_SOURCE_DOWN',
    'DATA_SOURCE_RECOVERED',
  ]

  it('are worded for people, in their own group beside Daily summary', () => {
    expect(notificationEventLabel('DATA_SOURCE_DOWN')).toBe(
      'Data source: not delivering',
    )
    expect(notificationEventLabel('DATA_SOURCE_RECOVERED')).toBe(
      'Data source: back online',
    )
    const groups = groupKnownEvents(server)
    expect(groups.map(g => g.title)).toEqual([
      'Model health',
      'Daily summary',
      'Data sources',
    ])
    expect(groups[2]?.options.map(o => [o.event, o.label])).toEqual([
      ['DATA_SOURCE_DOWN', 'Not delivering'],
      ['DATA_SOURCE_RECOVERED', 'Back online'],
    ])
  })

  it('are opt-in: a new channel does not start with them ticked', () => {
    expect(DEFAULT_ON_EVENTS).not.toContain('DATA_SOURCE_DOWN')
    expect(DEFAULT_ON_EVENTS).not.toContain('DATA_SOURCE_RECOVERED')
  })

  it('stay out of the picker when the server does not offer them, and never land in "Other"', () => {
    const groups = groupKnownEvents(['MONITORING_ALERT', 'DAILY_SUMMARY'])
    expect(groups.map(g => g.title)).not.toContain('Data sources')
    expect(groups.map(g => g.title)).not.toContain('Other')
    expect(groupKnownEvents(server).map(g => g.title)).not.toContain('Other')
  })
})
