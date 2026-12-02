import { describe, expect, it } from 'vitest'
import {
  deployBlockReason,
  formatBytes,
  inputKnowledge,
  isImportedAlgorithm,
} from '../model-import-setup'
import { hasModelFileExtension } from '@/services/model-import'
import type { ModelImportInfo } from '@/services/model-import'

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

describe('isImportedAlgorithm', () => {
  it('is true only for an uploaded model', () => {
    expect(isImportedAlgorithm('imported')).toBe(true)
    for (const a of ['ridge', 'ols', 'lstm', '', null, undefined]) {
      expect(isImportedAlgorithm(a)).toBe(false)
    }
  })
})
