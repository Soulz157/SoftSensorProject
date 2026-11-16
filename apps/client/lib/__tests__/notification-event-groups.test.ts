import { describe, it, expect } from 'vitest'
import { groupKnownEvents } from '../notification-event-groups'

const ALL = [
  'MONITORING_ALERT',
  'MONITORING_WARNING',
  'SENSOR_FROZEN',
  'MONITORING_RECOVERED',
  'PREFLIGHT_FAILED',
  'MODEL_STARTED',
  'MODEL_STOPPED',
  'VERSION_PROMOTED',
  'ROLLED_BACK',
  'RETRAIN_SUCCEEDED',
  'RETRAIN_FAILED',
  'DAILY_SUMMARY',
]

describe('groupKnownEvents', () => {
  it('places every known event in its module, in a fixed order', () => {
    const groups = groupKnownEvents(ALL)
    expect(groups.map(g => [g.title, g.options.length])).toEqual([
      ['Model health', 4],
      ['Running & deployment', 3],
      ['Versions & retraining', 4],
      ['Daily summary', 1],
    ])
  })

  it('drops a group the server does not offer', () => {
    const groups = groupKnownEvents(['MONITORING_ALERT'])
    expect(groups.map(g => g.id)).toEqual(['health'])
    expect(groups[0]?.options).toEqual([
      { event: 'MONITORING_ALERT', label: 'Critical' },
    ])
  })

  it('an event it does not know goes to "Other", never disappears', () => {
    const groups = groupKnownEvents(['MONITORING_ALERT', 'SOME_NEW_EVENT'])
    expect(groups.at(-1)).toMatchObject({
      id: 'other',
      options: [{ event: 'SOME_NEW_EVENT', label: 'SOME_NEW_EVENT' }],
    })
  })
})
