import { describe, expect, it } from 'vitest'
import {
  approvalSegments,
  checkSummary,
  decisionState,
  shortChecksum,
} from '../model-import-admin'
import type { UploadedModelRow } from '@/services/model-import-admin'

const ROW: UploadedModelRow = {
  id: 'imp-1',
  fileName: 'boiler.joblib',
  sizeBytes: 2048,
  checksum: 'abcdef0123456789'.repeat(4),
  status: 'VALID',
  validation: null,
  uploadedBy: 'Ada Lovelace',
  uploadedAt: '2026-11-24T08:00:00.000Z',
  approvedBy: null,
  approvedAt: null,
  draft: {
    id: 'd-1',
    name: 'Boiler',
    workspace: { id: 'w-1', name: 'Plant A' },
  },
}

describe('decisionState', () => {
  it('is waiting only for a file that passed the check and has no decision', () => {
    expect(decisionState(ROW)).toBe('waiting')
  })

  it('is approved once approvedAt is set, whatever the status', () => {
    expect(
      decisionState({ ...ROW, approvedAt: '2026-11-24T09:00:00.000Z' }),
    ).toBe('approved')
  })

  it.each(['UPLOADED', 'VALIDATING', 'INVALID'] as const)(
    'is not a decision to make while the file is %s',
    status => {
      expect(decisionState({ ...ROW, status })).toBe('not-checked')
    },
  )
})

describe('approvalSegments', () => {
  it('is unknown, not zero, until the list has loaded', () => {
    expect(approvalSegments(null).map(s => s.value)).toEqual([null, null])
  })

  it('counts waiting and approved, and flags only waiting as needing attention', () => {
    const rows = [
      ROW,
      { ...ROW, id: 'imp-2' },
      { ...ROW, id: 'imp-3', approvedAt: '2026-11-24T09:00:00.000Z' },
      { ...ROW, id: 'imp-4', status: 'INVALID' as const },
    ]
    const [waiting, approved] = approvalSegments(rows)

    expect(waiting).toMatchObject({ value: '2', attention: true })
    expect(approved).toMatchObject({ value: '1' })
    expect(approved?.attention).toBeUndefined()
  })

  it('does not flag attention when nothing is waiting', () => {
    expect(approvalSegments([])[0]).toMatchObject({
      value: '0',
      attention: false,
    })
  })
})

describe('checkSummary', () => {
  it('shows the model class and rows scored', () => {
    expect(checkSummary({ modelClass: 'Pipeline', rowsScored: 1200 })).toBe(
      'Pipeline · 1,200 rows scored',
    )
  })

  it('shows the refusal reason instead, when the check refused the file', () => {
    expect(
      checkSummary({ runId: 'r-1', reason: 'This is not a Pipeline.' }),
    ).toBe('This is not a Pipeline.')
  })

  it.each([
    null,
    undefined,
    'x',
    3,
    {},
    { modelClass: null, rowsScored: null },
  ])('is null when nothing usable was recorded (%j)', value => {
    expect(checkSummary(value)).toBeNull()
  })
})

describe('shortChecksum', () => {
  it('keeps enough to compare by eye', () => {
    expect(shortChecksum(ROW.checksum)).toBe('abcdef012345')
  })
})
