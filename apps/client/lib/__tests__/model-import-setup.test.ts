import { describe, expect, it } from 'vitest'
import {
  deployBlockReason,
  formatBytes,
  inputKnowledge,
  isImportedAlgorithm,
  matchModelInputs,
  moveTag,
  parseTagList,
  pickableWindow,
  presetInputs,
  toStamp,
  setupProblem,
  toDatasetInput,
  toggleTag,
} from '../model-import-setup'
import { hasModelFileExtension } from '@/services/model-import'
import type { ModelImportInfo } from '@/services/model-import'
import type { PresetDocument, PresetFeature } from '@/lib/feature-preset'
import type { ImportSetup } from '@/store/model-import'

const GOOD: ImportSetup = {
  sourceId: 'src-1',
  featureTags: ['TAG_A', 'TAG_B'],
  targetTag: 'LAB_X',
  start: '2026-11-01T08:00',
  end: '2026-11-02T08:00',
}

describe('toggleTag', () => {
  it('adds a tag at the end and removes it again, keeping the others in order', () => {
    expect(toggleTag(['A', 'B'], 'C')).toEqual(['A', 'B', 'C'])
    expect(toggleTag(['A', 'B', 'C'], 'B')).toEqual(['A', 'C'])
  })

  it('does not mutate its input', () => {
    const tags = ['A']
    toggleTag(tags, 'B')
    expect(tags).toEqual(['A'])
  })
})

describe('setupProblem', () => {
  it('accepts a complete setup', () => {
    expect(setupProblem(GOOD)).toBeNull()
  })

  it.each<[Partial<ImportSetup>, RegExp]>([
    [{ sourceId: '' }, /data source/],
    [{ featureTags: [] }, /input tag/],
    [{ targetTag: '' }, /lab tag the model predicts/],
    [{ targetTag: 'TAG_A' }, /cannot also be an input/],
    [{ start: '' }, /start and end/],
    [{ end: 'not a date' }, /start and end/],
    [{ end: '2026-11-01T08:00' }, /after the start/],
    [{ end: '2026-10-31T08:00' }, /after the start/],
  ])('refuses %j', (patch, message) => {
    expect(setupProblem({ ...GOOD, ...patch })).toMatch(message)
  })
})

describe('toDatasetInput', () => {
  it('sends ISO times and keeps the tag order the user chose', () => {
    const input = toDatasetInput(GOOD)

    expect(input.featureTags).toEqual(['TAG_A', 'TAG_B'])
    expect(input.targetTag).toBe('LAB_X')
    expect(input.startTime).toBe(new Date('2026-11-01T08:00').toISOString())
    expect(input.endTime).toBe(new Date('2026-11-02T08:00').toISOString())
  })

  it('refuses an incomplete range rather than sending Invalid Date', () => {
    expect(() => toDatasetInput({ ...GOOD, start: '' })).toThrow(/incomplete/)
  })
})

describe('hasModelFileExtension', () => {
  it.each(['model.joblib', 'MODEL.PKL', 'a.b.joblib'])('accepts %s', name => {
    expect(hasModelFileExtension(name)).toBe(true)
  })

  it.each(['model.zip', 'model.pkl.exe', 'joblib', 'model.onnx'])(
    'refuses %s',
    name => {
      expect(hasModelFileExtension(name)).toBe(false)
    },
  )
})

describe('formatBytes', () => {
  it('uses the unit that keeps the number short', () => {
    expect(formatBytes(512)).toBe('512 B')
    expect(formatBytes(2048)).toBe('2.0 KB')
    expect(formatBytes(5 * 1024 * 1024)).toBe('5.0 MB')
  })
})

describe('deployBlockReason', () => {
  const FILE: ModelImportInfo = {
    id: 'imp-1',
    fileName: 'boiler.joblib',
    sizeBytes: 2048,
    checksum: 'a'.repeat(64),
    status: 'VALID',
    validation: null,
    approvedAt: null,
    createdAt: '2026-11-24T08:00:00.000Z',
  }

  it('lets an approved file go live', () => {
    expect(
      deployBlockReason({ ...FILE, approvedAt: '2026-11-24T09:00:00.000Z' }),
    ).toBeNull()
  })

  it('holds an unapproved file back and says saving is still fine', () => {
    expect(deployBlockReason(FILE)).toMatch(/administrator/)
    expect(deployBlockReason(FILE)).toMatch(/save the model now/)
  })

  it('holds back when no file is known rather than assuming approval', () => {
    expect(deployBlockReason(null)).toMatch(/No model file/)
  })
})

describe('toStamp / pickableWindow', () => {
  const NOW = new Date(2026, 10, 24, 9, 5) // local 2026-11-24 09:05

  it('writes a naive local stamp with zero padding', () => {
    expect(toStamp(NOW)).toBe('2026-11-24T09:05')
    expect(toStamp(new Date(2026, 0, 3, 0, 0))).toBe('2026-01-03T00:00')
  })

  it('pages back ten years and stops at now, so no future day can be picked', () => {
    expect(pickableWindow(NOW)).toEqual({
      min: '2016-11-24T09:05',
      max: '2026-11-24T09:05',
    })
  })

  it('takes the number of years as given', () => {
    expect(pickableWindow(NOW, 2).min).toBe('2024-11-24T09:05')
  })
})

describe('moveTag', () => {
  const TAGS = ['A', 'B', 'C']

  it('moves a tag up or down one place', () => {
    expect(moveTag(TAGS, 1, -1)).toEqual(['B', 'A', 'C'])
    expect(moveTag(TAGS, 1, 1)).toEqual(['A', 'C', 'B'])
  })

  it('does nothing at either end, or for an index that is not there', () => {
    expect(moveTag(TAGS, 0, -1)).toEqual(TAGS)
    expect(moveTag(TAGS, 2, 1)).toEqual(TAGS)
    expect(moveTag(TAGS, 7, -1)).toEqual(TAGS)
  })

  it('does not mutate its input', () => {
    const tags = ['A', 'B']
    moveTag(tags, 0, 1)
    expect(tags).toEqual(['A', 'B'])
  })
})

describe('parseTagList', () => {
  it('reads one name per line, keeping the order given', () => {
    expect(parseTagList('TAG_C\nTAG_A\r\nTAG_B')).toEqual([
      'TAG_C',
      'TAG_A',
      'TAG_B',
    ])
  })

  it('also splits on commas, semicolons and tabs, and trims each name', () => {
    expect(parseTagList(' TAG_A , TAG_B;TAG_C\tTAG_D ')).toEqual([
      'TAG_A',
      'TAG_B',
      'TAG_C',
      'TAG_D',
    ])
  })

  it('drops blanks and repeats, the first occurrence winning', () => {
    expect(parseTagList('TAG_A\n\n TAG_B \nTAG_A')).toEqual(['TAG_A', 'TAG_B'])
  })

  it('never lists the lab tag as an input', () => {
    expect(parseTagList('TAG_A\nLAB_X\nTAG_B', 'LAB_X')).toEqual([
      'TAG_A',
      'TAG_B',
    ])
  })

  it('keeps the case of the name as typed', () => {
    expect(parseTagList('tag_a\nTAG_A')).toEqual(['tag_a', 'TAG_A'])
  })
})

describe('inputKnowledge', () => {
  const base = {
    status: 'DONE' as const,
    inputNames: null,
    inputCount: null,
    error: null,
  }

  it('is unknown before or without an inspection', () => {
    expect(inputKnowledge(undefined)).toEqual({ kind: 'unknown' })
    expect(inputKnowledge(null)).toEqual({ kind: 'unknown' })
    expect(inputKnowledge({ ...base, status: 'RUNNING' })).toEqual({
      kind: 'unknown',
    })
  })

  it('is unknown when the inspection failed, whatever it recorded', () => {
    expect(
      inputKnowledge({
        ...base,
        status: 'FAILED',
        inputNames: ['A'],
        error: 'No module named xgboost',
      }),
    ).toEqual({ kind: 'unknown' })
  })

  it('prefers the names when the model recorded them', () => {
    expect(
      inputKnowledge({ ...base, inputNames: ['A', 'B'], inputCount: 2 }),
    ).toEqual({ kind: 'names', names: ['A', 'B'] })
  })

  it('falls back to the count for a model fitted on a plain array', () => {
    expect(inputKnowledge({ ...base, inputCount: 3 })).toEqual({
      kind: 'count',
      count: 3,
    })
  })

  it('treats an empty name list or a zero count as nothing known', () => {
    expect(inputKnowledge({ ...base, inputNames: [], inputCount: 0 })).toEqual({
      kind: 'unknown',
    })
  })
})

describe('matchModelInputs', () => {
  it('keeps the model order and sorts each name into exact, case-only or missing', () => {
    const resolved = new Map([
      ['FLOW_1', { actualName: 'FLOW_1' }],
      ['temp_2', { actualName: 'TEMP_2' }],
    ])

    expect(matchModelInputs(['temp_2', 'FLOW_1', 'PRES_3'], resolved)).toEqual({
      matched: ['FLOW_1'],
      caseOnly: [{ model: 'temp_2', source: 'TEMP_2' }],
      missing: ['PRES_3'],
    })
  })

  it('reads a hit with no canonical name as the name asked for', () => {
    const resolved = new Map([['A', { actualName: null }]])
    expect(matchModelInputs(['A'], resolved).matched).toEqual(['A'])
  })
})

describe('presetInputs', () => {
  const feature = (over: Partial<PresetFeature>): PresetFeature => ({
    type: 'raw_tag',
    name: 'X',
    formula: null,
    description: '',
    range: '',
    range_parsed: null,
    relation: '',
    required_base_tags: [],
    parse_warnings: [],
    ...over,
  })
  const doc = (over: Partial<PresetDocument>): PresetDocument => ({
    schema_version: 2,
    preset_id: 'p-1',
    unit: 'U1',
    config_no: 1,
    name: 'Boiler purity',
    plant: 'P',
    sampling_point: 'S',
    target_y: 'PURITY.lab',
    features: [],
    required_base_tags: [],
    incomplete: false,
    ...over,
  })

  it('takes every base tag in the preset order, deduped, and the lab tag apart', () => {
    const result = presetInputs(
      doc({
        features: [
          feature({ name: 'FLOW_1', required_base_tags: ['FLOW_1'] }),
          feature({
            type: 'equation',
            name: 'RATIO',
            formula: 'FLOW_1 / TEMP_2',
            required_base_tags: ['FLOW_1', 'TEMP_2'],
          }),
          feature({ name: 'PRES_3', required_base_tags: ['PRES_3'] }),
        ],
        required_base_tags: ['FLOW_1', 'TEMP_2', 'PRES_3'],
      }),
    )

    expect(result).toEqual({
      featureTags: ['FLOW_1', 'TEMP_2', 'PRES_3'],
      targetTag: 'PURITY.lab',
      equationCount: 1,
    })
  })

  it('never lists the lab tag as an input, even if a feature reads it', () => {
    const result = presetInputs(
      doc({
        features: [feature({ required_base_tags: ['PURITY.lab', 'FLOW_1'] })],
      }),
    )
    expect(result.featureTags).toEqual(['FLOW_1'])
  })

  it('still counts a tag only listed in the union', () => {
    expect(
      presetInputs(doc({ required_base_tags: ['ONLY_IN_UNION'] })).featureTags,
    ).toEqual(['ONLY_IN_UNION'])
  })
})

describe('isImportedAlgorithm', () => {
  it('is true only for an uploaded model', () => {
    expect(isImportedAlgorithm('imported')).toBe(true)
    for (const a of ['ridge', 'ols', 'lstm', '', null, undefined]) {
      expect(isImportedAlgorithm(a)).toBe(false)
    }
  })
})
