import { describe, expect, it } from 'vitest'
import {
  evidenceFacts,
  filterEntries,
  formatSpan,
  rangeCovering,
  type HealthTimelineEntry,
} from '../model-health-timeline'

const entry = (
  id: string,
  category: HealthTimelineEntry['category'],
): HealthTimelineEntry => ({
  id,
  type: 'event',
  kind: 'X',
  category,
  severity: 'INFO',
  startedAt: '2026-11-01T00:00:00.000Z',
  lastAt: '2026-11-01T00:00:00.000Z',
  open: false,
  occurrences: 1,
  headline: id,
  hint: null,
  statusPath: [],
  reasons: [],
  playbook: { category, trust: 'ok', action: null, owner: null },
  evidence: null,
  diagnosis: null,
  episodeIds: [],
  ack: null,
  notes: [],
  shelves: [],
})

describe('model health timeline helpers', () => {
  const now = Date.parse('2026-11-16T00:00:00.000Z')

  it('picks the smallest range that still shows the start', () => {
    expect(rangeCovering('2026-11-15T12:00:00.000Z', now)).toBe('24h')
    expect(rangeCovering('2026-11-12T00:00:00.000Z', now)).toBe('7d')
    expect(rangeCovering('2026-10-20T00:00:00.000Z', now)).toBe('1m')
    expect(rangeCovering('2025-01-01T00:00:00.000Z', now)).toBe('1y')
  })

  it('splits problems from activity', () => {
    const rows = [entry('a', 'activity'), entry('b', 'lab-mismatch')]
    expect(filterEntries(rows, 'problems').map(r => r.id)).toEqual(['b'])
    expect(filterEntries(rows, 'activity').map(r => r.id)).toEqual(['a'])
    expect(filterEntries(rows, 'all')).toHaveLength(2)
  })

  it('formats spans', () => {
    expect(formatSpan(45 * 60_000)).toBe('45 min')
    expect(formatSpan(3 * 3_600_000)).toBe('3 h')
    expect(formatSpan(3 * 86_400_000)).toBe('3 d')
  })

  it('states the evidence, frozen tags first', () => {
    expect(
      evidenceFacts({
        worstColumn: 'Flow-10',
        maxOutOfRangePct: 12.34,
        sdRatio: 2.44,
        warnSd: 2,
        criticalSd: 3,
        frozenColumns: ['Level-1'],
      }),
    ).toEqual([
      'Not updating: Level-1',
      'Lab residual 2.4 SD (warn 2 / critical 3)',
      'Flow-10 outside training range 12.3% of the time',
    ])
    expect(evidenceFacts(null)).toEqual([])
  })
})
