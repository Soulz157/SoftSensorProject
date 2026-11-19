import { describe, it, expect } from 'vitest'
import {
  canonicalise,
  criterionEqual,
  criterionLabel,
  evaluateCriterion,
  isLegacyCriterion,
  offerablePairs,
  operatorSymbol,
  pairLabel,
  pairsEqual,
  type AcceptanceCriterion,
  type ComparisonCriterion,
  type ComparisonFigures,
  NO_SD_FIGURES,
  type ComparisonPair,
} from './acceptance-criteria'
import type { SourcedMetrics } from './metric-source'
import type { ResidualSdCell } from './residual-sd'

const T = 'test-split' as const
const V = 'holdout' as const

function testSplit(over: Partial<Omit<SourcedMetrics, 'source'>> = {}) {
  return {
    source: 'test-split',
    r2: 0.9,
    rmse: 0.5,
    mae: 0.4,
    ...over,
  } satisfies SourcedMetrics
}

function holdout(over: Partial<Omit<SourcedMetrics, 'source'>> = {}) {
  return {
    source: 'holdout',
    r2: 0.8,
    rmse: 0.169,
    mae: 0.14,
    rowCount: 1153,
    droppedUnlabelled: 0,
    droppedBadFeatures: 0,
    ...over,
  } satisfies SourcedMetrics
}

function cvEstimate(over: Partial<Omit<SourcedMetrics, 'source'>> = {}) {
  return {
    source: 'cv-fold-estimate',
    nSplits: 5,
    mean: { r2: 0.6, rmse: 0.4, mae: 0.3 },
    std: { r2: 0.02, rmse: 0.05, mae: 0.03 },
    ...over,
  } satisfies SourcedMetrics
}

function figures(over: Partial<ComparisonFigures> = {}): ComparisonFigures {
  return {
    sourcedMetrics: [],
    // "This surface fetched no SD" — the default every case starts from.
    sd: NO_SD_FIGURES,
    holdoutAbsence: null,
    ...over,
  }
}

function sd(over: Partial<ResidualSdCell> = {}): ResidualSdCell {
  return { value: 0.4, source: 'test-split', absence: null, ...over }
}

function comparison(
  left: ComparisonCriterion['left'],
  operator: ComparisonCriterion['operator'],
  right: ComparisonCriterion['right'],
): ComparisonCriterion {
  return { kind: 'comparison', left, operator, right }
}

describe('offerablePairs — derived, free operands, three rules', () => {
  const pairs = offerablePairs()
  const key = (o: { metric: string; source?: string }) =>
    `${o.metric}:${o.source}`
  /** Every figure the given operand may be compared with, either side. */
  const partnersOf = (metric: string, source: string) =>
    new Set(
      pairs
        .filter(
          p =>
            key(p.left) === `${metric}:${source}` ||
            key(p.right) === `${metric}:${source}`,
        )
        .map(p =>
          key(p.left) === `${metric}:${source}` ? key(p.right) : key(p.left),
        ),
    )

  it('Test RMSE meets Validate RMSE and MAE, the SD and the lab values’ SD — not its own MAE', () => {
    expect(partnersOf('rmse', T)).toEqual(
      new Set([
        'rmse:holdout',
        'mae:holdout',
        'sd:test-split',
        'target-sd:test-split',
      ]),
    )
  })

  it('across splits the order is not fixed, so MAE and error SD meet the OTHER split’s RMSE', () => {
    expect(partnersOf('mae', T).has('rmse:holdout')).toBe(true)
    expect(partnersOf('sd', T).has('rmse:holdout')).toBe(true)
  })

  it('within ONE split MAE vs RMSE is refused, in either direction (AC24); the prediction SD has no fixed order so it is offered', () => {
    for (const source of [T, V]) {
      expect(partnersOf('rmse', source).has(`mae:${source}`)).toBe(false)
      expect(partnersOf('mae', source).has(`rmse:${source}`)).toBe(false)
    }
    expect(partnersOf('rmse', T).has('sd:test-split')).toBe(true)
    expect(partnersOf('sd', T).has('rmse:test-split')).toBe(true)
  })

  it('the SD of the lab values is offered against errors in the same units', () => {
    expect(partnersOf('target-sd', T)).toEqual(
      new Set([
        'rmse:test-split',
        'mae:test-split',
        'sd:test-split',
        'rmse:holdout',
        'mae:holdout',
      ]),
    )
  })

  it('no operand is unlabelled and none is a Validate SD of either kind', () => {
    const all = pairs.flatMap(p => [p.left, p.right])
    expect(all.every(o => o.source !== undefined)).toBe(true)
    expect(
      all.some(
        o => (o.metric === 'sd' || o.metric === 'target-sd') && o.source === V,
      ),
    ).toBe(false)
  })

  it('R² meets only R² (never an error in target units) (AC25)', () => {
    const r2 = pairs.filter(
      p => p.left.metric === 'r2' || p.right.metric === 'r2',
    )
    expect(r2.length).toBeGreaterThan(0)
    expect(
      r2.every(p => p.left.metric === 'r2' && p.right.metric === 'r2'),
    ).toBe(true)
  })

  it('never offers a figure against itself, and lists each pair once', () => {
    expect(pairs.some(p => key(p.left) === key(p.right))).toBe(false)
    const seen = pairs.map(p => [key(p.left), key(p.right)].sort().join('|'))
    expect(new Set(seen).size).toBe(seen.length)
  })
})

describe('canonicalise / criterionEqual — the mirror is refused, not just the reverse comparator (AC31/AC38/V17)', () => {
  it('a criterion and its operand-swapped, operator-inverted mirror canonicalise identically', () => {
    const a = comparison({ metric: 'rmse', source: 'holdout' }, 'lt', {
      metric: 'rmse',
      source: 'test-split',
    })
    const mirror = comparison({ metric: 'rmse', source: 'test-split' }, 'gt', {
      metric: 'rmse',
      source: 'holdout',
    })
    expect(canonicalise(a)).toEqual(canonicalise(mirror))
    expect(criterionEqual(a, mirror)).toBe(true)
  })

  it('two criteria over the same pair but genuinely different operators are NOT equal', () => {
    const a = comparison({ metric: 'mae', source: T }, 'lt', {
      metric: 'sd',
      source: T,
    })
    const b = comparison({ metric: 'mae', source: T }, 'gt', {
      metric: 'sd',
      source: T,
    })
    expect(criterionEqual(a, b)).toBe(false)
  })

  it('two criteria over different pairs are never equal', () => {
    const a = comparison({ metric: 'rmse', source: 'holdout' }, 'lt', {
      metric: 'rmse',
      source: 'test-split',
    })
    const b = comparison({ metric: 'mae', source: 'holdout' }, 'lt', {
      metric: 'mae',
      source: 'test-split',
    })
    expect(criterionEqual(a, b)).toBe(false)
  })

  it('every r2-floor criterion equals every other — it carries no operands', () => {
    expect(criterionEqual({ kind: 'r2-floor' }, { kind: 'r2-floor' })).toBe(
      true,
    )
  })

  it('pairsEqual is order-independent, matching canonicalise', () => {
    const a: ComparisonPair = {
      left: { metric: 'rmse', source: 'holdout' },
      right: { metric: 'rmse', source: 'test-split' },
    }
    const b: ComparisonPair = {
      left: { metric: 'rmse', source: 'test-split' },
      right: { metric: 'rmse', source: 'holdout' },
    }
    expect(pairsEqual(a, b)).toBe(true)
  })
})

describe('evaluateCriterion — comparisons, both operands negative included (AC27/V15)', () => {
  it('evaluates a pinned same-metric cross-source comparison', () => {
    const criterion = comparison({ metric: 'rmse', source: 'holdout' }, 'lt', {
      metric: 'rmse',
      source: 'test-split',
    })
    const result = evaluateCriterion(
      criterion,
      figures({
        sourcedMetrics: [testSplit({ rmse: 0.42 }), holdout({ rmse: 0.81 })],
      }),
    )
    expect(result.verdict).toBe('fail') // 0.81 is not < 0.42
    expect(result.left.value).toBeCloseTo(0.81)
    expect(result.right.value).toBeCloseTo(0.42)
  })

  it('evaluates R² correctly with BOTH operands negative', () => {
    const criterion = comparison({ metric: 'r2', source: 'holdout' }, 'gt', {
      metric: 'r2',
      source: 'test-split',
    })
    const result = evaluateCriterion(
      criterion,
      figures({
        sourcedMetrics: [testSplit({ r2: -1_110_858 }), holdout({ r2: -4.2 })],
      }),
    )
    expect(result.verdict).toBe('pass') // -4.2 > -1,110,858
    expect(result.left.value).toBeCloseTo(-4.2)
    expect(result.right.value).toBeCloseTo(-1_110_858)
  })

  it('judges a Test metric against the Test error SD', () => {
    const result = evaluateCriterion(
      comparison({ metric: 'mae', source: T }, 'lt', {
        metric: 'sd',
        source: T,
      }),
      figures({
        sourcedMetrics: [testSplit({ mae: 0.3 }), holdout({ mae: 0.5 })],
        sd: { error: sd({ value: 0.4 }), lab: null },
      }),
    )
    // 0.3 (test mae) < 0.4 (error sd), never 0.5 (holdout mae).
    expect(result.left.value).toBeCloseTo(0.3)
    expect(result.verdict).toBe('pass')
  })
})

describe('evaluateCriterion — Test RMSE against the SD of the lab values', () => {
  const criterion = comparison({ metric: 'rmse', source: T }, 'lt', {
    metric: 'target-sd',
    source: T,
  })

  it('passes when the model beats guessing the mean, fails when it does not', () => {
    const lab = sd({ value: 1.2 })
    expect(
      evaluateCriterion(
        criterion,
        figures({
          sourcedMetrics: [testSplit({ rmse: 0.5 })],
          sd: { error: null, lab },
        }),
      ).verdict,
    ).toBe('pass')
    expect(
      evaluateCriterion(
        criterion,
        figures({
          sourcedMetrics: [testSplit({ rmse: 1.5 })],
          sd: { error: null, lab },
        }),
      ).verdict,
    ).toBe('fail')
  })

  it('reads the SAME verdict as R² > 0 when SD(y) is the population SD', () => {
    // R² = 1 - RMSE²/SD(y)² for an unbiased fit: RMSE < SD(y) <=> R² > 0.
    const sdY = 2
    const rmse = 1.4
    const r2 = 1 - (rmse * rmse) / (sdY * sdY)
    expect(r2).toBeGreaterThan(0)
    expect(
      evaluateCriterion(
        criterion,
        figures({
          sourcedMetrics: [testSplit({ rmse, r2 })],
          sd: { error: null, lab: sd({ value: sdY }) },
        }),
      ).verdict,
    ).toBe('pass')
  })

  it('a CV run has no test split, so it reads not-evaluated with that reason', () => {
    const result = evaluateCriterion(
      criterion,
      figures({
        sourcedMetrics: [cvEstimate()],
        sd: {
          error: null,
          lab: sd({ value: null, absence: 'no-test-split' }),
        },
      }),
    )
    expect(result.verdict).toBe('not-evaluated')
    expect(result.right.absence).toBe('no-test-split')
  })

  it('never reads a Validate SD — there is none', () => {
    const result = evaluateCriterion(
      comparison({ metric: 'rmse', source: V }, 'lt', {
        metric: 'target-sd',
        source: V,
      }),
      figures({
        sourcedMetrics: [holdout({ rmse: 0.2 })],
        sd: { error: sd(), lab: sd({ value: 3 }) },
      }),
    )
    expect(result.verdict).toBe('not-evaluated')
  })

  it('an operand with no source (made before sources were mandatory) reads as Test', () => {
    const result = evaluateCriterion(
      comparison({ metric: 'mae' }, 'lt', { metric: 'sd' }),
      figures({
        sourcedMetrics: [testSplit({ mae: 0.3 }), holdout({ mae: 0.9 })],
        sd: { error: sd({ value: 0.4 }), lab: null },
      }),
    )
    expect(result.left.value).toBeCloseTo(0.3)
    expect(result.verdict).toBe('pass')
  })
})

describe('evaluateCriterion — not-evaluated is never fail, both absence directions (AC14/V13)', () => {
  const criterion = comparison({ metric: 'rmse', source: 'holdout' }, 'lt', {
    metric: 'rmse',
    source: 'test-split',
  })

  it("reads not-evaluated, naming the reason, when the left operand's source is entirely absent", () => {
    const result = evaluateCriterion(
      criterion,
      figures({
        sourcedMetrics: [testSplit()],
        holdoutAbsence: 'no-dataset-holdout',
      }),
    )
    expect(result.verdict).toBe('not-evaluated')
    expect(result.left.absence).toBe('no-dataset-holdout')
  })

  it("reads not-evaluated when the right operand's field is null though the source exists", () => {
    expect(
      evaluateCriterion(
        criterion,
        figures({ sourcedMetrics: [holdout(), testSplit({ rmse: null })] }),
      ).verdict,
    ).toBe('not-evaluated')
  })

  it("reads not-evaluated for an SD-bearing pair when no SD was fetched (Step 3's own preview)", () => {
    expect(
      evaluateCriterion(
        comparison({ metric: 'mae', source: T }, 'lt', {
          metric: 'sd',
          source: T,
        }),
        figures({ sourcedMetrics: [testSplit()], sd: NO_SD_FIGURES }),
      ).verdict,
    ).toBe('not-evaluated')
  })

  it('reads not-evaluated for the r2-floor criterion when no holdout figure exists, never a false pass', () => {
    expect(
      evaluateCriterion(
        { kind: 'r2-floor' },
        figures({
          sourcedMetrics: [testSplit()],
          holdoutAbsence: 'not-scored-yet',
        }),
      ).verdict,
    ).toBe('not-evaluated')
  })
})

describe('isLegacyCriterion — both prior shapes are detected by shape (V19)', () => {
  it("identifies T07's {metric, source, value} shape", () => {
    expect(
      isLegacyCriterion({ metric: 'rmse', source: 'holdout', value: 0.5 }),
    ).toBe(true)
  })

  it("identifies T11's {left, right, ratio} shape", () => {
    expect(
      isLegacyCriterion({
        left: { metric: 'rmse', source: 'holdout' },
        right: { metric: 'mae', source: 'holdout' },
        ratio: 1.3,
      }),
    ).toBe(true)
  })

  it('does not misidentify a current-shape comparison criterion', () => {
    expect(
      isLegacyCriterion(
        comparison({ metric: 'rmse', source: 'holdout' }, 'lt', {
          metric: 'rmse',
          source: 'test-split',
        }),
      ),
    ).toBe(false)
  })

  it('does not misidentify a current-shape r2-floor criterion', () => {
    expect(isLegacyCriterion({ kind: 'r2-floor' } as AcceptanceCriterion)).toBe(
      false,
    )
  })
})

describe('labels', () => {
  it('operatorSymbol renders < and > only', () => {
    expect(operatorSymbol('lt')).toBe('<')
    expect(operatorSymbol('gt')).toBe('>')
  })

  it('pairLabel names the split for every operand, and the two SDs by what they measure', () => {
    expect(
      pairLabel({
        left: { metric: 'rmse', source: 'holdout' },
        right: { metric: 'rmse', source: 'test-split' },
      }),
    ).toBe('Validate RMSE vs Test RMSE')
    expect(
      pairLabel({
        left: { metric: 'rmse', source: T },
        right: { metric: 'target-sd', source: T },
      }),
    ).toBe('Test RMSE vs Test SD of lab values')
    expect(
      pairLabel({
        left: { metric: 'mae', source: T },
        right: { metric: 'sd', source: T },
      }),
    ).toBe('Test MAE vs Test error SD')
  })

  it('criterionLabel renders the operator between the two operand labels', () => {
    expect(
      criterionLabel(
        comparison({ metric: 'rmse', source: 'holdout' }, 'lt', {
          metric: 'rmse',
          source: 'test-split',
        }),
      ),
    ).toBe('Validate RMSE < Test RMSE')
  })

  it('criterionLabel renders the r2-floor criterion as a fixed threshold', () => {
    expect(criterionLabel({ kind: 'r2-floor' })).toBe('Validate R² ≥ 0')
  })
})
