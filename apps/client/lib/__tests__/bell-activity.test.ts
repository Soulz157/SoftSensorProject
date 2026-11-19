import { describe, expect, it } from 'vitest'
import type { ActivityItem } from '@/services/activity-feed'
import type { NotificationEventItem } from '@/types'
import { mergeBellActivity, newestCreatedAt } from '../bell-activity'

const platform = (id: string, createdAt: string): ActivityItem => ({
  id,
  kind: 'ADDED_TO_WORKSPACE',
  audience: 'ACCOUNT',
  headline: `p-${id}`,
  href: null,
  workspaceName: 'Olefins Unit',
  createdAt,
  unread: true,
})

const model = (id: string, createdAt: string): NotificationEventItem => ({
  id,
  modelId: 'm-1',
  modelName: 'Soft Sensor C',
  axis: 'DEPLOY',
  kind: 'RETRAIN_SUCCEEDED',
  severity: 'INFO',
  fromStatus: null,
  toStatus: null,
  reason: null,
  createdAt,
  unread: true,
})

describe('mergeBellActivity', () => {
  it('interleaves platform and model events newest first', () => {
    const out = mergeBellActivity(
      [
        platform('a', '2026-11-16T05:00:00.000Z'),
        platform('b', '2026-11-16T01:00:00.000Z'),
      ],
      [
        model('x', '2026-11-16T04:00:00.000Z'),
        model('y', '2026-11-16T00:30:00.000Z'),
      ],
    )
    expect(out.map(e => `${e.source}:${e.item.id}`)).toEqual([
      'platform:a',
      'model:x',
      'platform:b',
      'model:y',
    ])
  })

  it('equal times keep platform first, and neither list is dropped', () => {
    const t = '2026-11-16T03:00:00.000Z'
    const out = mergeBellActivity([platform('a', t)], [model('x', t)])
    expect(out.map(e => e.source)).toEqual(['platform', 'model'])
    expect(mergeBellActivity([], [])).toEqual([])
    expect(mergeBellActivity([platform('a', t)], [])).toHaveLength(1)
  })

  it('does not mutate what it is given', () => {
    const p = [platform('a', '2026-11-16T01:00:00.000Z')]
    const m = [model('x', '2026-11-16T02:00:00.000Z')]
    mergeBellActivity(p, m)
    expect(p).toHaveLength(1)
    expect(m).toHaveLength(1)
  })
})

describe('newestCreatedAt — the one watermark for both feeds', () => {
  it('is the newest across every list, not the first list’s', () => {
    // The model feed alone would give 04:00 and leave the 05:00 platform
    // event unread forever.
    expect(
      newestCreatedAt(
        [{ createdAt: '2026-11-16T04:00:00.000Z' }],
        [
          { createdAt: '2026-11-16T05:00:00.000Z' },
          { createdAt: '2026-11-16T01:00:00.000Z' },
        ],
      ),
    ).toBe('2026-11-16T05:00:00.000Z')
  })

  it('works when only one list has anything', () => {
    expect(
      newestCreatedAt([], [{ createdAt: '2026-11-16T05:00:00.000Z' }]),
    ).toBe('2026-11-16T05:00:00.000Z')
    expect(
      newestCreatedAt([{ createdAt: '2026-11-16T04:00:00.000Z' }], []),
    ).toBe('2026-11-16T04:00:00.000Z')
  })

  it('nothing shown, nothing to mark', () => {
    expect(newestCreatedAt([], [])).toBeUndefined()
    expect(newestCreatedAt()).toBeUndefined()
  })
})
