import { describe, it, expect } from 'vitest'
import {
  criterionEqual,
  criterionLabel,
  evaluateCriterion,
  evaluateRetrainCriterion,
  NO_SD_FIGURES,
  retrainCriterionKey,
  retrainCriterionLabel,
  retrainThresholdOperands,
  retrainThresholdRefusal,
  runPartnersOf,
  runThresholdRefusal,
  type ComparisonFigures,
  type RetrainFigures,
  type ThresholdCriterion,
} from './acceptance-criteria'
import type { SourcedMetrics } from './metric-source'

const testSplit = {
  source: 'test-split',
  r2: 0.9,
  rmse: 1.84,
  mae: 1.32,
} satisfies SourcedMetrics

const figures: ComparisonFigures = {
  sourcedMetrics: [testSplit],
  sd: NO_SD_FIGURES,
  holdoutAbsence: null,
}

describe('run threshold criteria (metric vs typed number)', () => {
  const rmseBelow2: ThresholdCriterion = {
    kind: 'threshold',
    left: { metric: 'rmse', source: 'test-split' },
    operator: 'lt',
    value: 2,
  }

  it('passes and fails on the metric against the number', () => {
    expect(evaluateCriterion(rmseBelow2, figures).verdict).toBe('pass')
    expect(
      evaluateCriterion({ ...rmseBelow2, value: 1.5 }, figures).verdict,
    ).toBe('fail')
    expect(
      evaluateCriterion(
        {
          kind: 'threshold',
          left: { metric: 'r2', source: 'test-split' },
          operator: 'gt',
          value: 0.8,
        },
        figures,
      ).verdict,
    ).toBe('pass')
  })

  it('reads not-evaluated when the metric is absent, and reports the number as the right side', () => {
    const result = evaluateCriterion(
      { ...rmseBelow2, left: { metric: 'rmse', source: 'holdout' } },
      figures,
    )
    expect(result.verdict).toBe('not-evaluated')
    expect(result.right.value).toBe(2)
  })

  it('labels with the number and no unit', () => {
    expect(criterionLabel(rmseBelow2)).toBe('Test RMSE < 2')
  })

  it('treats the same metric, operator and number as one criterion', () => {
    expect(criterionEqual(rmseBelow2, { ...rmseBelow2 })).toBe(true)
    expect(criterionEqual(rmseBelow2, { ...rmseBelow2, value: 3 })).toBe(false)
    expect(criterionEqual(rmseBelow2, { kind: 'r2-floor' })).toBe(false)
  })

  it('refuses a number that would decide nothing', () => {
    expect(runThresholdRefusal({ metric: 'rmse' }, 0)).not.toBeNull()
    expect(runThresholdRefusal({ metric: 'sd' }, -1)).not.toBeNull()
    expect(
      runThresholdRefusal({ metric: 'target-sd', source: 'test-split' }, 0),
    ).not.toBeNull()
    expect(runThresholdRefusal({ metric: 'r2' }, 1)).not.toBeNull()
    expect(runThresholdRefusal({ metric: 'rmse' }, Number.NaN)).not.toBeNull()
    expect(runThresholdRefusal({ metric: 'sd' }, 2)).toBeNull()
    expect(runThresholdRefusal({ metric: 'r2' }, 0.8)).toBeNull()
  })

  it('never offers an always-one-way metric partner (MAE or error SD vs RMSE on one split)', () => {
    const partners = runPartnersOf({ metric: 'rmse', source: 'test-split' })
    expect(
      partners.some(p => p.metric === 'mae' && p.source === 'test-split'),
    ).toBe(false)
    // Error SD <= RMSE on one split (RMSE² = SD² + bias²): refused too.
    expect(partners.some(p => p.metric === 'sd')).toBe(false)
  })
})

describe('retrain threshold criteria', () => {
  const retrainFigures: RetrainFigures = {
    candidate: { rmse: 1.71, r2: 0.9, mae: 1.22, residualSd: 1.66 },
    current: { rmse: 1.95, r2: 0.86, mae: 1.4, residualSd: 1.9 },
    targetSd: 5.8,
  }

  it('evaluates a shared-window figure against a number, with the number as the right reading', () => {
    const result = evaluateRetrainCriterion(
      {
        kind: 'retrain-threshold',
        left: {
          metric: 'residual-sd',
          subject: 'candidate',
          population: 'shared-window',
        },
        operator: 'lt',
        value: 2,
      },
      retrainFigures,
    )
    expect(result.verdict).toBe('pass')
    expect(result.left.value).toBe(1.66)
    expect(result.right.value).toBe(2)
  })

  it('offers only shared-window figures, including SD of lab values', () => {
    const ops = retrainThresholdOperands()
    expect(ops.every(o => o.population === 'shared-window')).toBe(true)
    expect(ops.some(o => o.metric === 'target-sd')).toBe(true)
  })

  it('refuses off-window figures and numbers that decide nothing', () => {
    const left = {
      metric: 'rmse' as const,
      subject: 'candidate' as const,
      population: 'shared-window' as const,
    }
    expect(retrainThresholdRefusal(left, 0)).not.toBeNull()
    expect(
      retrainThresholdRefusal({ ...left, population: 'own-test' }, 2),
    ).not.toBeNull()
    expect(
      retrainThresholdRefusal({ ...left, metric: 'r2' }, 1.2),
    ).not.toBeNull()
    expect(retrainThresholdRefusal(left, 2)).toBeNull()
  })

  it('labels and keys a threshold distinctly from a comparison', () => {
    const c = {
      kind: 'retrain-threshold' as const,
      left: {
        metric: 'target-sd' as const,
        subject: 'window' as const,
        population: 'shared-window' as const,
      },
      operator: 'gt' as const,
      value: 1,
    }
    expect(retrainCriterionLabel(c)).toBe(
      'SD of lab values > 1 on the shared window',
    )
    expect(retrainCriterionKey(c)).not.toBe(
      retrainCriterionKey({ ...c, value: 2 }),
    )
  })
})
