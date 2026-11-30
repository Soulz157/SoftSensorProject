import { describe, expect, it } from 'vitest'
import {
  parseReferenceText,
  withCheckPeriod,
  type PendingCheckPeriod,
} from '../model-import-reference'
import { driftRangeText } from '@/app/(default)/models/create/components/pipeline/import-source-panel'

/** MODEL-IMPORT-023. A reference file without a period asks for one. */
const NO_PERIOD = {
  schemaVersion: 1,
  target: 's3303mlss.lab',
  inputs: ['FI101.PV', 'TI205.PV'],
  ranges: { 'FI101.PV': { min: 0, max: 120 } },
}

function pendingOf(doc: object): PendingCheckPeriod {
  const parsed = parseReferenceText(JSON.stringify(doc), 'mlss.json')
  if (parsed.ok || !parsed.needsPeriod)
    throw new Error('expected a pending period')
  return parsed.needsPeriod
}

describe('a reference file with no period', () => {
  it('is kept, waiting for the check period, not refused', () => {
    const pending = pendingOf(NO_PERIOD)
    expect(pending).toMatchObject({
      fileName: 'mlss.json',
      target: 's3303mlss.lab',
      inputCount: 2,
      interval: null,
    })
  })

  it('takes the picked period and interval, then holds up like any file', () => {
    const parsed = withCheckPeriod(
      pendingOf(NO_PERIOD),
      '2025-11-01T00:00',
      '2025-11-30T23:59',
      '1h',
    )
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    expect(parsed.summary.period?.start).toMatch(
      /^2025-11-01T00:00:00[+-]\d\d:\d\d$/,
    )
    expect(parsed.summary.interval).toBe('1h')
    expect(parsed.summary.rangeCount).toBe(1)
    expect(parsed.summary.fileName).toBe('mlss.json')
  })

  it("keeps the file's own interval", () => {
    const parsed = withCheckPeriod(
      pendingOf({ ...NO_PERIOD, interval: '5m' }),
      '2025-11-01T00:00',
      '2025-11-02T00:00',
      '1h',
    )
    expect(parsed.ok && parsed.summary.interval).toBe('5m')
  })

  it('refuses a picked period over 366 days, with the reason', () => {
    const parsed = withCheckPeriod(
      pendingOf(NO_PERIOD),
      '2024-01-01T00:00',
      '2025-11-01T00:00',
      '1h',
    )
    expect(parsed.ok).toBe(false)
    if (!parsed.ok) expect(parsed.error).toContain('366')
  })

  it('still refuses rows and a period together', () => {
    const parsed = parseReferenceText(
      JSON.stringify({
        ...NO_PERIOD,
        rows: [],
        evaluationPeriod: {
          start: '2025-11-01T00:00:00+07:00',
          end: '2025-11-02T00:00:00+07:00',
        },
      }),
      'x.json',
    )
    expect(parsed.ok).toBe(false)
    if (!parsed.ok) expect(parsed.needsPeriod).toBeUndefined()
  })
})

describe('driftRangeText', () => {
  const inputs = ['A.PV', 'B.PV']
  it('says when every input takes its range from the file', () => {
    expect(
      driftRangeText(inputs, { 'A.PV': {}, 'B.PV': {} }, 'the check period'),
    ).toContain("From the file's ranges for all 2 inputs")
  })
  it('splits the inputs when only some are ranged', () => {
    expect(driftRangeText(inputs, { 'A.PV': {} }, 'the check period')).toBe(
      "1 of 2 inputs from the file's ranges; the other 1 from the readings in the check period.",
    )
  })
  it('points to "ranges" when there are none', () => {
    expect(driftRangeText(inputs, undefined, 'the check period')).toContain(
      'Add "ranges"',
    )
  })
})
