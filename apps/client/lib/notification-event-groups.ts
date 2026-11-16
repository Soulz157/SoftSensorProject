import { notificationEventLabel } from '@/lib/notification-event-labels'

/**
 * The channel "Events" picker, arranged by what each part of the product
 * tells you — so a user picks "Model health" or "Daily summary", not a list
 * of wire codes. The wire values still come from the server's `knownEvents`;
 * a kind this file does not place lands in "Other" instead of vanishing.
 */
export interface EventOption {
  event: string
  /** One keyword: the status the model moves to (Critical, Normal,
   *  Running…), so every option in a module reads the same way. */
  label: string
  /** Short clarifier under the keyword, only where the word alone is not
   *  self-explanatory. */
  note?: string
}

export interface EventGroup {
  id: string
  title: string
  /** One line: what turning this group on is for. */
  purpose: string
  options: EventOption[]
}

const GROUPS: EventGroup[] = [
  {
    id: 'health',
    title: 'Model health',
    purpose:
      'A running model’s predictions look unreliable — and when they recover.',
    options: [
      { event: 'MONITORING_ALERT', label: 'Critical' },
      { event: 'MONITORING_WARNING', label: 'Warning' },
      {
        event: 'SENSOR_FROZEN',
        label: 'Frozen',
        note: 'An input tag stopped updating',
      },
      {
        event: 'MONITORING_RECOVERED',
        label: 'Normal',
        note: 'Back from a problem',
      },
    ],
  },
  {
    id: 'deploy',
    title: 'Running & deployment',
    purpose: 'A model starts, stops, or can’t start.',
    options: [
      {
        event: 'PREFLIGHT_FAILED',
        label: 'Failed',
        note: 'Deploy check failed, so it could not start',
      },
      { event: 'MODEL_STARTED', label: 'Running' },
      { event: 'MODEL_STOPPED', label: 'Stopped' },
    ],
  },
  {
    id: 'versions',
    title: 'Versions & retraining',
    purpose: 'The production version changes, or a retrain finishes.',
    options: [
      {
        event: 'VERSION_PROMOTED',
        label: 'Promoted',
        note: 'A new version went to production',
      },
      {
        event: 'ROLLED_BACK',
        label: 'Rolled back',
        note: 'Production went back to an earlier version',
      },
      {
        event: 'RETRAIN_SUCCEEDED',
        label: 'Retrained',
        note: 'New version ready to review',
      },
      { event: 'RETRAIN_FAILED', label: 'Retrain error' },
    ],
  },
  {
    id: 'summary',
    title: 'Daily summary',
    purpose:
      'One table every morning of the models that alerted in the last 24 h.',
    options: [{ event: 'DAILY_SUMMARY', label: 'Send the daily summary' }],
  },
  {
    id: 'data-sources',
    title: 'Data sources',
    purpose:
      'A data source stops delivering data to this workspace — and when it is back.',
    options: [
      {
        event: 'DATA_SOURCE_DOWN',
        label: 'Not delivering',
        note: 'Can’t connect for about 30 minutes, or models can’t read from it',
      },
      {
        event: 'DATA_SOURCE_RECOVERED',
        label: 'Back online',
        note: 'Only sent if you were told it went down',
      },
    ],
  },
]

/** The groups, limited to the events the server offers, in a fixed order.
 *  Empty groups are dropped. Pure. */
export function groupKnownEvents(knownEvents: readonly string[]): EventGroup[] {
  const offered = new Set(knownEvents)
  const placed = new Set<string>()
  const groups: EventGroup[] = []
  for (const g of GROUPS) {
    const options = g.options.filter(o => offered.has(o.event))
    options.forEach(o => placed.add(o.event))
    if (options.length > 0) groups.push({ ...g, options })
  }
  const rest = knownEvents.filter(e => !placed.has(e))
  if (rest.length > 0) {
    groups.push({
      id: 'other',
      title: 'Other',
      purpose: 'Events added after this list was written.',
      options: rest.map(event => ({
        event,
        label: notificationEventLabel(event),
      })),
    })
  }
  return groups
}
