import { describe, expect, it } from 'vitest'
import type {
  DataSourceCheck,
  DataSourceImpact,
  ImpactTag,
  TagCheck,
} from '@/services/data-sources'
import type { DataSourceHealthRow } from '@/lib/data-source-health'
import {
  ageLabel,
  buildRows,
  canCheckLive,
  filterRows,
  healthForSource,
  impactPhrase,
  impactSummary,
  tagProblem,
  unlistedModelsNote,
} from '../data-source-impact'

const m = (id: string, name = `Model ${id}`) => ({
  id,
  name,
  workspaceName: 'Olefins Unit',
})
const tag = (over: Partial<ImpactTag> = {}): ImpactTag => ({
  tag: 'Flow-10',
  running: [],
  trainedOn: [],
  hiddenRunning: 0,
  hiddenTrainedOn: 0,
  frozenIn: [],
  ...over,
})
const live = (over: Partial<TagCheck> = {}): TagCheck => ({
  tag: 'Flow-10',
  status: 'Good',
  value: 1,
  timestamp: '2026-11-17T07:59:00Z',
  stale: false,
  ...over,
})

describe('tagProblem', () => {
  it('a Bad tag is the worst, stale next, then frozen', () => {
    expect(tagProblem(tag(), live({ status: 'Bad' }))).toBe('bad')
    expect(tagProblem(tag(), live({ stale: true }))).toBe('stale')
    expect(tagProblem(tag({ frozenIn: [m('a')] }), null)).toBe('frozen')
  })

  it('a Good tag is still frozen when monitoring says a model sees it frozen', () => {
    expect(tagProblem(tag({ frozenIn: [m('a')] }), live())).toBe('frozen')
  })

  it('questionable and no-reading are lesser problems; Good and unchecked are none', () => {
    expect(tagProblem(tag(), live({ status: 'Questionable' }))).toBe(
      'questionable',
    )
    expect(tagProblem(tag(), live({ status: 'UNKNOWN' }))).toBe('unknown')
    expect(tagProblem(tag(), live())).toBeNull()
    expect(tagProblem(tag(), null)).toBeNull()
  })
})

describe('buildRows / filterRows', () => {
  const impact = {
    source: { id: 's1', name: 'Plant PI', type: 'aveva' },
    tags: [
      tag({ tag: 'A', running: [m('a', 'Soft Sensor C')] }),
      tag({ tag: 'B', running: [m('b')] }),
      tag({ tag: 'C', trainedOn: [m('c')] }),
    ],
    runningWithoutTags: [],
    hiddenRunningWithoutTags: 0,
    totals: { tags: 3, runningModels: 2, trainedOnModels: 1 },
  } satisfies DataSourceImpact
  const check: DataSourceCheck = {
    checkedAt: '2026-11-17T08:00:00Z',
    staleAfterMinutes: 15,
    truncated: false,
    tags: [live({ tag: 'B', status: 'Bad' }), live({ tag: 'C', stale: true })],
  }

  it('folds each tag’s live result and problem in; nothing before a check', () => {
    expect(buildRows(null, null)).toEqual([])
    const before = buildRows(impact, null)
    expect(before.every(r => r.live === null && r.problem === null)).toBe(true)
    const after = buildRows(impact, check)
    expect(after.map(r => r.problem)).toEqual([null, 'bad', 'stale'])
  })

  it('searches tag names and model names, case-insensitively', () => {
    const rows = buildRows(impact, check)
    const f = (search: string) =>
      filterRows(rows, { search, problemsFirst: false }).map(r => r.tag)
    expect(f('a')).toEqual(['A'])
    expect(f('soft sensor')).toEqual(['A'])
    expect(f('model c')).toEqual(['C'])
    expect(f('')).toEqual(['A', 'B', 'C'])
    expect(f('zzz')).toEqual([])
  })

  it('"Problems first" puts the worst on top and keeps exposure order for ties', () => {
    const rows = buildRows(impact, check)
    expect(
      filterRows(rows, { search: '', problemsFirst: true }).map(r => r.tag),
    ).toEqual(['B', 'C', 'A'])
  })
})

describe('wording', () => {
  it('summarises the source', () => {
    expect(
      impactSummary({ tags: 18, runningModels: 5, trainedOnModels: 2 }),
    ).toBe('18 tags · 5 running models · 2 trained on')
    expect(
      impactSummary({ tags: 1, runningModels: 1, trainedOnModels: 0 }),
    ).toBe('1 tag · 1 running model · 0 trained on')
  })

  it('says who is hit now and who at retrain, counting hidden models', () => {
    expect(
      impactPhrase(
        tag({ running: [m('a')], hiddenRunning: 2, trainedOn: [m('c')] }),
      ),
    ).toBe('3 running models hit now · 1 model at retrain')
    expect(impactPhrase(tag({ trainedOn: [m('c')] }))).toBe(
      '1 model at retrain',
    )
    expect(impactPhrase(tag())).toBe('No model uses this tag')
  })

  it('notes running models whose tags are not recorded', () => {
    expect(unlistedModelsNote(0)).toBeNull()
    expect(unlistedModelsNote(1)).toMatch(/1 running model reads/)
    expect(unlistedModelsNote(3)).toMatch(/3 running models read/)
  })

  it('words a reading’s age', () => {
    const now = Date.parse('2026-11-17T08:00:00Z')
    expect(ageLabel('2026-11-17T07:59:40Z', now)).toBe('just now')
    expect(ageLabel('2026-11-17T07:57:00Z', now)).toBe('3 min ago')
    expect(ageLabel('2026-11-17T05:00:00Z', now)).toBe('3 h ago')
    expect(ageLabel('2026-11-14T08:00:00Z', now)).toBe('3 d ago')
    expect(ageLabel(null, now)).toBe('')
    expect(ageLabel('garbage', now)).toBe('')
  })

  it('only PI sources can be checked live', () => {
    expect(canCheckLive('aveva')).toBe(true)
    expect(canCheckLive('sql')).toBe(false)
  })
})

describe('healthForSource', () => {
  const row = (over: Partial<DataSourceHealthRow>): DataSourceHealthRow => ({
    id: 's1',
    name: 'Plant PI',
    type: 'aveva',
    workspaceId: 'w1',
    health: 'CONNECTED',
    checkedAt: null,
    lastOkAt: null,
    fetchFailingModels: 0,
    ...over,
  })

  it('a problem in any workspace wins; otherwise the first; null when none', () => {
    expect(
      healthForSource(
        [row({}), row({ workspaceId: 'w2', health: 'FETCH_FAILED' })],
        's1',
      ),
    ).toBe('FETCH_FAILED')
    expect(healthForSource([row({ health: 'UNKNOWN' })], 's1')).toBe('UNKNOWN')
    expect(healthForSource([row({ id: 's9' })], 's1')).toBeNull()
    expect(healthForSource(null, 's1')).toBeNull()
  })
})
