import { describe, expect, it } from 'vitest'
import {
  deriveRecipe,
  parseReferenceText,
  referenceFromForm,
  referenceInputsProblem,
  referenceTemplate,
} from '../model-import-reference'

/** MODEL-IMPORT-007. The reference file is read in the browser first, with
 *  the same rules the server applies again. */

const labelledRows = Array.from({ length: 30 }, (_, i) => ({
  timestamp: new Date(Date.UTC(2026, 9, 1, i)).toISOString(),
  TAG_A: i,
  TAG_B: 2 * i,
  LAB_X: 3 * i,
}))

const GOOD = {
  schemaVersion: 1,
  target: 'LAB_X',
  inputs: ['TAG_A', 'TAG_B'],
  metrics: { r2: 0.9, rmse: 1.2, mae: 0.8, mape: 3.1 },
  rows: [
    ...labelledRows,
    {
      timestamp: '2026-10-03T09:00:00+07:00',
      TAG_A: 1,
      TAG_B: null,
      LAB_X: null,
    },
  ],
}

const parse = (doc: unknown) =>
  parseReferenceText(JSON.stringify(doc), 'r.json')

describe('parseReferenceText', () => {
  it('summarises a good file', () => {
    const out = parse(GOOD)
    expect(out.ok).toBe(true)
    if (!out.ok) return
    expect(out.summary).toEqual({
      fileName: 'r.json',
      inputs: ['TAG_A', 'TAG_B'],
      target: 'LAB_X',
      rowCount: 31,
      labelledCount: 30,
      period: null,
      interval: null,
      featureCount: 0,
      rawTags: ['TAG_A', 'TAG_B'],
      rangeCount: 0,
      metrics: GOOD.metrics,
    })
  })

  it('accepts the downloadable template, which uses an evaluation period', () => {
    const out = parseReferenceText(referenceTemplate(), 't.json')
    expect(out.ok).toBe(true)
    if (!out.ok) return
    expect(out.summary.period).not.toBeNull()
    expect(out.summary.rowCount).toBeNull()
  })

  it('takes an evaluation period in place of rows (MODEL-IMPORT-011)', () => {
    const { rows: _rows, ...rest } = GOOD
    void _rows
    const out = parse({
      ...rest,
      evaluationPeriod: {
        start: '2026-09-01T00:00:00+07:00',
        end: '2026-10-01T00:00:00+07:00',
      },
      interval: '5m',
    })
    expect(out.ok).toBe(true)
    if (!out.ok) return
    expect(out.summary).toMatchObject({
      period: {
        start: '2026-09-01T00:00:00+07:00',
        end: '2026-10-01T00:00:00+07:00',
      },
      interval: '5m',
      rowCount: null,
      labelledCount: null,
    })
  })

  it.each([
    [
      'both rows and a period',
      {
        evaluationPeriod: {
          start: '2026-09-01T00:00:00Z',
          end: '2026-10-01T00:00:00Z',
        },
      },
      'not both',
    ],
    [
      'a period that ends before it starts',
      {
        rows: undefined,
        evaluationPeriod: {
          start: '2026-10-01T00:00:00Z',
          end: '2026-09-01T00:00:00Z',
        },
      },
      'after',
    ],
    [
      'a period in the future',
      {
        rows: undefined,
        evaluationPeriod: {
          start: '2026-01-01T00:00:00Z',
          end: '2099-01-01T00:00:00Z',
        },
      },
      'future',
    ],
    [
      'a period over a year',
      {
        rows: undefined,
        evaluationPeriod: {
          start: '2024-01-01T00:00:00Z',
          end: '2026-01-01T00:00:00Z',
        },
      },
      '366',
    ],
    [
      'a malformed interval',
      {
        rows: undefined,
        evaluationPeriod: {
          start: '2026-09-01T00:00:00Z',
          end: '2026-10-01T00:00:00Z',
        },
        interval: '5 min',
      },
      'interval',
    ],
  ])('refuses %s', (_name, over, expected) => {
    const out = parse({ ...GOOD, ...over })
    expect(out.ok).toBe(false)
    if (out.ok) return
    expect(out.error).toContain(expected)
  })

  it.each([
    ['not json', null, 'not valid JSON'],
    ['wrong version', { ...GOOD, schemaVersion: 2 }, 'schemaVersion'],
    ['no target', { ...GOOD, target: '' }, '"target"'],
    ['no inputs', { ...GOOD, inputs: [] }, '"inputs"'],
    [
      'repeated input',
      { ...GOOD, inputs: ['TAG_A', 'TAG_A'] },
      'more than once',
    ],
    ['target as input', { ...GOOD, inputs: ['TAG_A', 'LAB_X'] }, 'also listed'],
    ['missing mae', { ...GOOD, metrics: { r2: 1, rmse: 1 } }, 'mae'],
    [
      'text metric',
      { ...GOOD, metrics: { ...GOOD.metrics, note: 'x' } },
      'note',
    ],
    ['no rows', { ...GOOD, rows: [] }, '"rows"'],
    [
      'untimed row',
      { ...GOOD, rows: [{ TAG_A: 1, TAG_B: 1, LAB_X: 1 }] },
      'Row 1',
    ],
    [
      'row without a key',
      {
        ...GOOD,
        rows: [{ timestamp: '2026-10-01T08:00:00Z', TAG_A: 1, LAB_X: 1 }],
      },
      'TAG_B',
    ],
    [
      'no lab value',
      {
        ...GOOD,
        rows: [
          {
            timestamp: '2026-10-01T08:00:00Z',
            TAG_A: 1,
            TAG_B: 1,
            LAB_X: null,
          },
        ],
      },
      'at least 30',
    ],
    [
      'repeated time',
      {
        ...GOOD,
        rows: [...labelledRows, { ...labelledRows[0] }],
      },
      'repeats',
    ],
  ])('refuses %s', (_name, doc, expected) => {
    const out =
      doc === null ? parseReferenceText('{nope', 'r.json') : parse(doc)
    expect(out.ok).toBe(false)
    if (out.ok) return
    expect(out.error).toContain(expected)
  })
})

describe('referenceInputsProblem', () => {
  it('ignores order when the model recorded its input names', () => {
    expect(
      referenceInputsProblem(['TAG_A', 'TAG_B'], {
        kind: 'names',
        names: ['TAG_B', 'TAG_A'],
      }),
    ).toBeNull()
  })

  it('names what is missing and what is extra', () => {
    expect(
      referenceInputsProblem(['TAG_A', 'TAG_B'], {
        kind: 'names',
        names: ['TAG_A', 'TAG_C'],
      }),
    ).toContain('the model needs TAG_C; the model does not use TAG_B')
  })

  it('checks the count when only that is known, and nothing when unknown', () => {
    expect(
      referenceInputsProblem(['TAG_A'], { kind: 'count', count: 2 }),
    ).toContain('expects 2')
    expect(referenceInputsProblem(['TAG_A'], { kind: 'unknown' })).toBeNull()
  })
})

describe('referenceFromForm (MODEL-IMPORT-012)', () => {
  const FORM = {
    inputs: ['TAG_A', ' TAG_B '],
    target: 'LAB_X',
    start: '2026-09-01T00:00',
    end: '2026-10-01T23:59',
    interval: '5m',
  }

  it('turns the fields into a reference checked by the file rules, no metrics needed', () => {
    const out = referenceFromForm(FORM)
    expect(out.ok).toBe(true)
    if (!out.ok) return
    expect(out.summary).toMatchObject({
      fileName: 'Entered on this page',
      inputs: ['TAG_A', 'TAG_B'],
      target: 'LAB_X',
      interval: '5m',
      metrics: null,
    })
    // Local wall-clock with this browser's offset, so PI reads plant time.
    expect(out.summary.period?.start).toMatch(
      /^2026-09-01T00:00:00[+-]\d\d:\d\d$/,
    )
  })

  it('refuses what a file would be refused for', () => {
    const out = referenceFromForm({ ...FORM, target: 'TAG_A' })
    expect(out.ok).toBe(false)
  })

  it('accepts a file without metrics too', () => {
    const { metrics: _m, ...rest } = GOOD
    void _m
    const out = parse(rest)
    expect(out.ok && out.summary.metrics).toBeNull()
  })
})

describe('a recipe of platform features (MODEL-IMPORT-014)', () => {
  const doc = {
    schemaVersion: 1,
    target: 'LAB_X',
    inputs: ['TAG_A__lag24', 'TAG_B__roll24_std', 'TAG_A__sub__TAG_B'],
    features: [
      { kind: 'lag', tag: 'TAG_A', k: 24 },
      { kind: 'rolling', tag: 'TAG_B', window: 24, agg: 'std' },
      { kind: 'arith', tags: ['TAG_A', 'TAG_B'], op: 'sub' },
    ],
    evaluationPeriod: {
      start: '2026-09-01T00:00:00+07:00',
      end: '2026-10-01T00:00:00+07:00',
    },
    interval: '1h',
  }

  it('reads the raw tags from PI and names the features the platform way', () => {
    const out = parse(doc)
    expect(out.ok).toBe(true)
    if (!out.ok) return
    expect(out.summary.featureCount).toBe(3)
    expect(out.summary.rawTags).toEqual(['TAG_A', 'TAG_B'])
  })

  it.each([
    [
      'without a period',
      { evaluationPeriod: undefined, rows: GOOD.rows },
      'needs "evaluationPeriod"',
    ],
    [
      'a step missing a field',
      { features: [{ kind: 'lag', tag: 'TAG_A' }] },
      'missing a field',
    ],
    [
      'a step reading the target',
      { features: [{ kind: 'lag', tag: 'LAB_X', k: 1 }] },
      'reads the target',
    ],
    [
      'inputs that use none of the features',
      { inputs: ['TAG_A'] },
      'None of the features',
    ],
  ])('refuses %s', (_n, over, expected) => {
    const out = parse({ ...doc, ...over })
    expect(out.ok).toBe(false)
    if (out.ok) return
    expect(out.error).toContain(expected)
  })
})

describe('a recipe read off the model’s own names (MODEL-IMPORT-015)', () => {
  const NAMES = [
    'FIC307.PV',
    'FIC318.PV',
    'FIC307.PV_diff',
    'FIC307.PV_lag6h',
    'FIC307.PV_rmean24h',
    'FIC307.PV_rstd12h',
    'FIC307.PV_minus_FIC318.PV',
  ]

  it('derives each step with the model’s name as its output, hours as rows', () => {
    const out = deriveRecipe(NAMES, '1h')
    expect(out && 'features' in out && out.features).toEqual([
      { kind: 'delta', tag: 'FIC307.PV', output: 'FIC307.PV_diff' },
      { kind: 'lag', tag: 'FIC307.PV', k: 6, output: 'FIC307.PV_lag6h' },
      {
        kind: 'rolling',
        tag: 'FIC307.PV',
        window: 24,
        agg: 'mean',
        output: 'FIC307.PV_rmean24h',
      },
      {
        kind: 'rolling',
        tag: 'FIC307.PV',
        window: 12,
        agg: 'std',
        output: 'FIC307.PV_rstd12h',
      },
      {
        kind: 'arith',
        tags: ['FIC307.PV', 'FIC318.PV'],
        op: 'sub',
        output: 'FIC307.PV_minus_FIC318.PV',
      },
    ])
    // 15-minute steps: 6 hours = 24 rows.
    const quarter = deriveRecipe(['A_lag6h'], '15m')
    expect(quarter && 'features' in quarter && quarter.features[0]?.k).toBe(24)
  })

  it('needs the interval, and nothing when no name is engineered', () => {
    expect(deriveRecipe(NAMES, null)).toMatchObject({
      error: expect.stringContaining('interval'),
    })
    expect(deriveRecipe(['A', 'B'], '1h')).toBeNull()
  })

  it('a JSON listing engineered inputs needs no "features": base tags are read from PI', () => {
    const out = parse({
      schemaVersion: 1,
      target: 'LAB_X',
      inputs: NAMES,
      evaluationPeriod: {
        start: '2026-09-01T00:00:00+07:00',
        end: '2026-10-01T00:00:00+07:00',
      },
      interval: '1h',
    })
    expect(out.ok).toBe(true)
    if (!out.ok) return
    expect(out.summary.rawTags).toEqual(['FIC307.PV', 'FIC318.PV'])
    expect(out.summary.featureCount).toBe(5)
    expect(out.reference.features?.[1]?.output).toBe('FIC307.PV_lag6h')
  })

  it('the on-page form does the same with the model file’s names', () => {
    const out = referenceFromForm({
      inputs: NAMES,
      target: 'LAB_X',
      start: '2026-09-01T00:00',
      end: '2026-10-01T00:00',
      interval: '1h',
    })
    expect(out.ok && out.summary.rawTags).toEqual(['FIC307.PV', 'FIC318.PV'])
  })
})

describe('range control per input tag (MODEL-IMPORT-016)', () => {
  const base = {
    schemaVersion: 1,
    target: 'LAB_X',
    inputs: ['TAG_A', 'TAG_B'],
    evaluationPeriod: {
      start: '2026-09-01T00:00:00+07:00',
      end: '2026-10-01T00:00:00+07:00',
    },
  }

  it('counts the tags given a range', () => {
    const out = parse({ ...base, ranges: { TAG_A: { min: 0, max: 10 } } })
    expect(out.ok && out.summary.rangeCount).toBe(1)
  })

  it('accepts a base tag behind an engineered input', () => {
    const out = parse({
      ...base,
      inputs: ['TAG_A_lag6h'],
      interval: '1h',
      ranges: { TAG_A: { min: 0, max: 10 }, TAG_A_lag6h: { min: 0, max: 10 } },
    })
    expect(out.ok).toBe(true)
  })

  it.each([
    [{ LAB_X: { min: 0, max: 1 } }, 'names the target'],
    [{ OTHER: { min: 0, max: 1 } }, 'neither an input'],
    [{ TAG_A: { min: 3, max: 1 } }, 'greater than min'],
    [{ TAG_A: { min: 'a', max: 1 } }, 'needs a number'],
  ])('refuses %#', (ranges, expected) => {
    const out = parse({ ...base, ranges })
    expect(out.ok).toBe(false)
    if (out.ok) return
    expect(out.error).toContain(expected)
  })
})
