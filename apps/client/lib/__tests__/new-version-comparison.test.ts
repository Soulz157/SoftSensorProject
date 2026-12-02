import { describe, expect, it } from 'vitest'
import { compareWithCurrent, versionToReplace } from '../new-version-comparison'
import type { ModelVersionRow } from '@/services/model-version'

const row = (over: Partial<ModelVersionRow>): ModelVersionRow => ({
  id: 'v',
  version: 1,
  name: null,
  stage: 'ARCHIVED',
  algorithm: 'ridge',
  retrainStrategy: null,
  createdAt: '2026-11-01T00:00:00Z',
  archivedAt: null,
  metrics: { r2: 0.8, rmse: 1.0, mae: 0.8 },
  ...over,
})

describe('versionToReplace', () => {
  it('is the live version, else the newest', () => {
    const live = row({ version: 2, stage: 'PRODUCTION' })
    expect(versionToReplace([row({ version: 5 }), live])).toBe(live)
    expect(
      versionToReplace([row({ version: 1 }), row({ version: 3 })])?.version,
    ).toBe(3)
    expect(versionToReplace([])).toBeNull()
  })
})

describe('compareWithCurrent', () => {
  it('reads R² higher-is-better and RMSE/MAE lower-is-better', () => {
    const out = compareWithCurrent([row({ stage: 'PRODUCTION', version: 2 })], {
      r2: 0.9,
      rmse: 1.2,
      mae: 0.8,
    })
    expect(out?.current.version).toBe(2)
    expect(out?.rows.map(r => r.better)).toEqual(['upload', 'current', null])
    expect(out?.rows[0]?.delta).toBeCloseTo(0.1)
    expect(out?.uploadWins).toBe(1)
    expect(out?.currentWins).toBe(1)
  })

  it('leaves a metric uncompared when either side lacks it', () => {
    const out = compareWithCurrent(
      [row({ metrics: { r2: null, rmse: 1, mae: 1 } })],
      { r2: 0.9, rmse: 0.5 },
    )
    expect(out?.rows[0]).toMatchObject({
      current: null,
      delta: null,
      better: null,
    })
    expect(out?.rows[2]).toMatchObject({ upload: null, better: null })
  })

  it('is null without a version or a measurement', () => {
    expect(compareWithCurrent([], { r2: 1 })).toBeNull()
    expect(compareWithCurrent([row({})], null)).toBeNull()
  })
})
