import { describe, expect, it } from 'vitest'
import {
  draftProblem,
  fillFromPreset,
  looksLikePiPoint,
  presetEquations,
  presetLabel,
  slug,
  suggestFormulas,
  usedBy,
  withFormulas,
} from '../import-formulas'
import { parseReferenceText, tokenizeFormula } from '../model-import-reference'
import type { PresetDocument, PresetFeature } from '../feature-preset'
import type { ReferenceFile } from '@/services/model-import'

const eq = (name: string, formula: string, tags: string[]): PresetFeature => ({
  type: 'equation',
  name,
  formula,
  description: '',
  range: '',
  range_parsed: null,
  relation: '',
  required_base_tags: tags,
  parse_warnings: [],
})

// The S202 preset as stored (names slugged by the workbook parser).
const S202 = {
  schema_version: 2,
  preset_id: 's-202-no1',
  unit: 'S-202',
  config_no: 1,
  name: 'S-202 No.1',
  plant: '',
  sampling_point: '',
  target_y: 's202spgr60/60f.lab',
  features: [
    eq(
      'Spgr_in_feed_Header_1',
      '(S001Spgr60/60f.Lab*FI001.PV)/(FI003.PV+FI001.PV)',
      ['S001Spgr60/60f.Lab', 'FI001.PV', 'FI003.PV'],
    ),
    eq('CKB_ratio_per_total_feed', 'FI211.PV/(FY107.CPV+FIC114A.PV/1000)', [
      'FI211.PV',
      'FY107.CPV',
      'FIC114A.PV',
    ]),
  ],
  required_base_tags: [],
  incomplete: false,
} as PresetDocument

describe('suggestFormulas', () => {
  it('matches a preset equation once both names are slugged, for the same lab tag', () => {
    const s = suggestFormulas(
      ['Spgr in feed Header#1'],
      'S202SPGR60/60F.lab',
      [],
      [S202],
    )
    expect(s.get('Spgr in feed Header#1')).toMatchObject({
      expr: '(S001Spgr60/60f.Lab*FI001.PV)/(FI003.PV+FI001.PV)',
      source: { kind: 'preset', presetColumn: 'Spgr_in_feed_Header_1' },
    })
  })

  it('never guesses a near name: the x100 ratio is left for the user', () => {
    const s = suggestFormulas(
      ['CKB draw ratio per total feed (x100, POC2026)'],
      's202spgr60/60f.lab',
      [],
      [S202],
    )
    expect(s.size).toBe(0)
  })

  it('ignores presets for another lab tag', () => {
    expect(
      suggestFormulas(['Spgr in feed Header#1'], 'other.lab', [], [S202]).size,
    ).toBe(0)
  })

  it('prefers a formula saved in the workspace under the exact name', () => {
    const s = suggestFormulas(
      ['Spgr in feed Header#1'],
      's202spgr60/60f.lab',
      [{ name: 'Spgr in feed Header#1', expr: 'FI001.PV', tags: ['FI001.PV'] }],
      [S202],
    )
    expect(s.get('Spgr in feed Header#1')?.source).toEqual({ kind: 'saved' })
  })

  it('slugs "#" and spaces alike', () => {
    expect(slug('Spgr in feed Header#1')).toBe(slug('Spgr_in_feed_Header_1'))
  })
})

describe('withFormulas', () => {
  const ref = {
    schemaVersion: 1,
    target: 's202spgr60/60f.lab',
    inputs: ['FY107.CPV', 'Spgr in feed Header#1'],
    evaluationPeriod: {
      start: '2026-02-01T00:00:00+07:00',
      end: '2026-02-28T00:00:00+07:00',
    },
    interval: '1h',
  } as ReferenceFile

  it('adds the formula as a recipe step; its tags become what is read from PI', () => {
    const parsed = withFormulas(ref, 'Entered on this page', [
      {
        name: 'Spgr in feed Header#1',
        expr: '(S001Spgr60/60f.Lab*FI001.PV)/(FI003.PV+FI001.PV)',
        tags: ['S001Spgr60/60f.Lab', 'FI001.PV', 'FI003.PV'],
      },
    ])
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    expect(parsed.summary.featureCount).toBe(1)
    expect(parsed.summary.rawTags).toEqual([
      'S001Spgr60/60f.Lab',
      'FI001.PV',
      'FI003.PV',
      'FY107.CPV',
    ])
  })

  it('ignores a formula left blank', () => {
    const parsed = withFormulas(ref, 'x', [
      { name: 'Spgr in feed Header#1', expr: ' ', tags: [] },
    ])
    expect(parsed.ok && parsed.summary.featureCount).toBe(0)
  })
})

describe('draftProblem / tokenizeFormula', () => {
  it('names a tag the formula reads but the tags miss', () => {
    expect(
      draftProblem({ name: 'x', expr: 'A.PV + B.PV', tags: ['A.PV'] }),
    ).toContain('B.PV')
  })

  it('keeps a tag holding "/" whole', () => {
    expect(
      tokenizeFormula('S001Spgr60/60f.Lab*FI001.PV', [
        'FI001.PV',
        'S001Spgr60/60f.Lab',
      ]).vars,
    ).toEqual({ c0: 'S001Spgr60/60f.Lab', c1: 'FI001.PV' })
  })
})

describe('a calculated base tag (MODEL-IMPORT-018)', () => {
  it('runs the formula before the rolling mean that reads it; only its tags are read from PI', () => {
    const parsed = parseReferenceText(
      JSON.stringify({
        schemaVersion: 1,
        target: 'x.lab',
        inputs: ['AI001A.PV', 'Total gas feed flow_rmean24h'],
        evaluationPeriod: {
          start: '2026-01-01T00:00:00+07:00',
          end: '2026-02-01T00:00:00+07:00',
        },
        interval: '1h',
      }),
      'Entered on this page',
    )
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    expect(parsed.summary.rawTags).toContain('Total gas feed flow')
    expect(usedBy(parsed.reference, 'Total gas feed flow')).toEqual([
      'Total gas feed flow_rmean24h',
    ])

    const next = withFormulas(parsed.reference, 'Entered on this page', [
      {
        name: 'Total gas feed flow',
        expr: 'FI001.PV + FI003.PV',
        tags: ['FI001.PV', 'FI003.PV'],
      },
    ])
    expect(next.ok).toBe(true)
    if (!next.ok) return
    expect(next.reference.features?.[0]).toMatchObject({ kind: 'formula' })
    expect(next.summary.rawTags).toEqual(['FI001.PV', 'FI003.PV', 'AI001A.PV'])
  })

  it('tells a PI point from a name to calculate', () => {
    expect(looksLikePiPoint('FI001.PV')).toBe(true)
    expect(looksLikePiPoint('S001Spgr60/60f.Lab')).toBe(true)
    expect(looksLikePiPoint('Total gas feed flow')).toBe(false)
    expect(
      looksLikePiPoint('Total naphthene and aromatic in naphtha header 1'),
    ).toBe(false)
  })
})

describe('presets across workbooks (MODEL-IMPORT-019)', () => {
  it('keeps the same preset slug from two workbooks apart, labelled as the Manager names it', () => {
    const eqs = presetEquations([
      { id: 'row-hot', workbook: 'HOT.xlsx', doc: S202 },
      { id: 'row-ut', workbook: 'UT.xlsx', doc: S202 },
    ])
    const keys = eqs.map(e => e.key)
    expect(new Set(keys).size).toBe(keys.length)
    expect(eqs[0]?.presetName).toBe('S-202 · No.1 — s202spgr60/60f.lab')
    expect(presetLabel(S202)).toBe('S-202 · No.1 — s202spgr60/60f.lab')
  })

  it('fills only the inputs a configuration has an equation for', () => {
    const hits = fillFromPreset(
      [
        'Spgr in feed Header#1',
        'CKB draw ratio per total feed (x100, POC2026)',
      ],
      { id: 'row-hot', workbook: 'HOT.xlsx', doc: S202 },
    )
    expect([...hits.keys()]).toEqual(['Spgr in feed Header#1'])
  })
})
