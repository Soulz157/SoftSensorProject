import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, it, expect } from 'vitest'
import {
  TAG_PALETTE_SIZE,
  assignTagColors,
  preferredTagColor,
  tagColorIndexOf,
} from '@/lib/tag-colors'
import { chartColorVar, syntheticTagMeta } from '@/lib/mock-readings'

/** Tag names shaped like the real catalogue: families that differ by one char. */
const names = (n: number) =>
  Array.from(
    { length: n },
    (_, i) => `${['Flow', 'Temperature', 'Pressure', 'Level'][i % 4]}-${i + 1}`,
  )

describe('tag palette', () => {
  it('has ten colours', () => {
    expect(TAG_PALETTE_SIZE).toBe(10)
  })

  it('gives a tag the same preferred colour every time, from 1 to 10', () => {
    for (const tag of names(60)) {
      const p = preferredTagColor(tag)
      expect(p).toBe(preferredTagColor(tag))
      expect(p).toBeGreaterThanOrEqual(1)
      expect(p).toBeLessThanOrEqual(10)
    }
  })

  it('spreads the preferred colour across all ten', () => {
    const used = new Set(names(200).map(preferredTagColor))
    expect(used.size).toBe(10)
  })
})

describe('assignTagColors', () => {
  it('never repeats a colour while there are ten tags or fewer', () => {
    for (let n = 1; n <= 10; n++) {
      for (let offset = 0; offset < 30; offset++) {
        const tags = names(n + offset).slice(offset)
        const map = assignTagColors(tags)
        const indexes = tags.map(t => map.get(t)!.index)
        expect(new Set(indexes).size).toBe(n)
      }
    }
  })

  it('keeps a tag on its preferred colour when that colour is free', () => {
    const [only] = names(1)
    expect(assignTagColors([only!]).get(only!)!.index).toBe(
      preferredTagColor(only!),
    )
  })

  it('moves a tag that collides to the next free colour, not a random one', () => {
    const pool = names(80)
    const a = pool[0]!
    const b = pool.find(
      t => t !== a && preferredTagColor(t) === preferredTagColor(a),
    )!
    const map = assignTagColors([a, b])
    expect(map.get(a)!.index).toBe(preferredTagColor(a))
    expect(map.get(b)!.index).toBe((preferredTagColor(a) % 10) + 1)
  })

  it('is stable for the same ordered input', () => {
    const tags = names(14)
    expect([...assignTagColors(tags)]).toEqual([...assignTagColors(tags)])
  })

  it('reads a duplicate in the input as one tag', () => {
    expect(assignTagColors(['Flow-1', 'Flow-1', 'Level-1']).size).toBe(2)
  })

  it('past ten tags, uses every colour before any repeats, and dashes the repeats', () => {
    const tags = names(14)
    const map = assignTagColors(tags)
    const entries = tags.map(t => map.get(t)!)

    const solid = entries.filter(e => !e.dashed)
    const dashed = entries.filter(e => e.dashed)
    expect(solid).toHaveLength(10)
    expect(new Set(solid.map(e => e.index)).size).toBe(10)
    expect(dashed).toHaveLength(4)
    // A dashed repeat reuses a colour a solid tag already has: the dash is
    // what tells the two apart.
    for (const d of dashed) {
      expect(solid.some(s => s.index === d.index)).toBe(true)
    }
  })

  it('gives the first ten tags the solid lines, whatever their colours', () => {
    const tags = names(13)
    const map = assignTagColors(tags)
    for (const t of tags.slice(0, 10)) expect(map.get(t)!.dashed).toBe(false)
    for (const t of tags.slice(10)) expect(map.get(t)!.dashed).toBe(true)
  })

  it('is empty for no tags', () => {
    expect(assignTagColors([]).size).toBe(0)
  })
})

describe('tagColorIndexOf', () => {
  it('uses the assigned colour for a tag in the map, the preferred one otherwise', () => {
    const tags = names(12)
    const map = assignTagColors(tags)
    for (const t of tags) {
      expect(tagColorIndexOf(map, t)).toBe(map.get(t)!.index)
    }
    expect(tagColorIndexOf(map, 'NotSelected-9')).toBe(
      preferredTagColor('NotSelected-9'),
    )
    expect(tagColorIndexOf(new Map(), 'Flow-1')).toBe(
      preferredTagColor('Flow-1'),
    )
  })
})

describe('the colour a tag falls back to elsewhere', () => {
  it('is the same preferred colour (so a chart outside the wizard agrees)', () => {
    for (const tag of names(30)) {
      expect(syntheticTagMeta(tag).chartIndex).toBe(preferredTagColor(tag))
    }
  })

  it('maps all ten to a css variable', () => {
    expect(chartColorVar(7)).toBe('var(--chart-7)')
    expect(chartColorVar(10)).toBe('var(--chart-10)')
  })
})

describe('globals.css', () => {
  const css = readFileSync(join(__dirname, '../../app/globals.css'), 'utf8')

  it('defines --chart-7 to --chart-10 in both themes', () => {
    for (const n of [7, 8, 9, 10]) {
      const defs = css.match(new RegExp(`--chart-${n}:\\s*oklch\\(`, 'g')) ?? []
      expect(defs, `--chart-${n} in light and dark`).toHaveLength(2)
    }
  })

  it('registers them with Tailwind so bg-chart-7 etc. exist', () => {
    for (const n of [7, 8, 9, 10]) {
      expect(css).toContain(`--color-chart-${n}: var(--chart-${n});`)
    }
  })

  it('keeps chart-1 to chart-6 as they were (they carry fixed meanings elsewhere)', () => {
    expect(css).toContain('--chart-6: oklch(0.58 0.24 350);')
    expect(css).toContain('--chart-6: oklch(0.68 0.24 350);')
  })
})
