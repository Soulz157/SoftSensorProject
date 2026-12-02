import { describe, it, expect, beforeEach } from 'vitest'
import { renderHook } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import { useTagColor } from '../use-tag-color'
import {
  dwRawDatasetAtom,
  dwRemovedTagsAtom,
  dwSelectedTagsAtom,
} from '@/store/dataset-studio'
import { assignTagColors, preferredTagColor } from '@/lib/tag-colors'

let store: ReturnType<typeof createStore>
beforeEach(() => {
  store = createStore()
})

function render() {
  return renderHook(() => useTagColor(), {
    wrapper: ({ children }) => <Provider store={store}>{children}</Provider>,
  })
}

const TAGS = [
  'Flow-1',
  'Flow-2',
  'Flow-3',
  'Temperature-1',
  'Temperature-2',
  'Pressure-1',
  'Pressure-2',
  'Level-1',
]
const dataset = (tags: string[]) => ({ tags, rows: [] })

describe('useTagColor', () => {
  it('gives every tag of the dataset a different colour', () => {
    store.set(dwRawDatasetAtom, dataset(TAGS))
    const { result } = render()
    const colours = TAGS.map(t => result.current.colorOf(t))
    expect(new Set(colours).size).toBe(TAGS.length)
    colours.forEach(c => expect(c).toMatch(/^var\(--chart-(10|[1-9])\)$/))
  })

  it('agrees with the pure assignment for the same ordered tags', () => {
    store.set(dwRawDatasetAtom, dataset(TAGS))
    const { result } = render()
    const expected = assignTagColors(TAGS)
    for (const t of TAGS) {
      expect(result.current.colorOf(t)).toBe(
        `var(--chart-${expected.get(t)!.index})`,
      )
    }
  })

  it('before anything is fetched, arranges the tags selected in Step 1, minus the removed ones', () => {
    store.set(dwSelectedTagsAtom, ['Flow-1', 'Flow-2', 'Level-1'])
    store.set(dwRemovedTagsAtom, ['Flow-2'])
    const { result } = render()
    const expected = assignTagColors(['Flow-1', 'Level-1'])
    expect(result.current.colorOf('Level-1')).toBe(
      `var(--chart-${expected.get('Level-1')!.index})`,
    )
  })

  it('uses the fetched dataset once there is one, not the Step 1 selection', () => {
    store.set(dwSelectedTagsAtom, ['A-1', 'A-2', 'A-3'])
    store.set(dwRawDatasetAtom, dataset(TAGS))
    const { result } = render()
    expect(result.current.colorOf('Flow-1')).toBe(
      `var(--chart-${assignTagColors(TAGS).get('Flow-1')!.index})`,
    )
  })

  it('falls back to a tag’s own preferred colour for one it was not told about', () => {
    store.set(dwRawDatasetAtom, dataset(TAGS))
    const { result } = render()
    expect(result.current.colorOf('Feature-lag-1')).toBe(
      `var(--chart-${preferredTagColor('Feature-lag-1')})`,
    )
  })

  it('works outside the wizard, with nothing selected', () => {
    const { result } = render()
    expect(result.current.colorOf('Flow-1')).toBe(
      `var(--chart-${preferredTagColor('Flow-1')})`,
    )
    expect(result.current.dashOf('Flow-1')).toBeUndefined()
  })

  it('dashes only the tags that repeat a colour once there are more than ten', () => {
    const many = Array.from({ length: 13 }, (_, i) => `Tag-${i + 1}`)
    store.set(dwRawDatasetAtom, dataset(many))
    const { result } = render()
    const dashed = many.filter(t => result.current.dashOf(t) !== undefined)
    expect(dashed).toEqual(many.slice(10))
    expect(result.current.dashOf(many[0]!)).toBeUndefined()
  })
})
