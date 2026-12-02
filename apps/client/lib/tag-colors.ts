/**
 * Series colours for tags (`--chart-1` to `--chart-10` in `app/globals.css`).
 *
 * A tag's colour used to come from a hash of its name alone, into five slots,
 * so any two tags could share a colour whatever else was on screen: pick five
 * tags and 95% of the time two matched. Two changes remove most of that:
 * ten colours instead of five, and, for the tags a dataset actually has
 * selected, a colour assigned across the WHOLE set so none repeats until there
 * are more tags than colours.
 *
 * Beyond ten tags a colour cannot stay unique; the repeats are marked
 * `dashed`, so a chart can tell the second use of a colour by its line, not
 * its hue alone.
 *
 * Pure module: no React, no IO.
 */

/** Colours a tag can take. The tokens are `--chart-1` to `--chart-10`. */
export const TAG_PALETTE_SIZE = 10

export type ChartIndex = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10

export interface TagColor {
  index: ChartIndex
  /** A repeat of a colour another tag already has: draw its line dashed. */
  dashed: boolean
}

/** Deterministic hash → [0, 1). Stable for a given string (FNV-1a). */
function hash01(seed: string): number {
  let h = 2166136261
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return ((h >>> 0) % 100000) / 100000
}

/**
 * The colour a tag leans toward on its own, from its name. It is what a tag
 * gets where there is no selection to arrange (a chart outside the dataset
 * wizard), and the first slot tried when the selection is arranged.
 */
export function preferredTagColor(tag: string): ChartIndex {
  const slot = Math.floor(hash01(`idx:${tag}`) * 1000) % TAG_PALETTE_SIZE
  return (slot + 1) as ChartIndex
}

/**
 * One colour per tag of an ORDERED set, with none repeated while the set fits
 * the palette.
 *
 * Each tag takes its preferred colour if no earlier tag has it, else the next
 * free colour after it (wrapping). Earlier tags in `tags` therefore keep their
 * preferred colour; later ones give way. Once every colour is taken the next
 * lap starts, and those tags are `dashed`. A repeated name counts once.
 *
 * Same ordered input, same output: the colours do not shuffle between renders.
 * They can move when a tag is added or removed (a later tag may move to or
 * from its preferred colour), which is the price of never repeating.
 */
export function assignTagColors(
  tags: readonly string[],
): Map<string, TagColor> {
  const out = new Map<string, TagColor>()
  const uses = Array<number>(TAG_PALETTE_SIZE).fill(0)

  for (const tag of tags) {
    if (out.has(tag)) continue
    const lap = Math.min(...uses)
    const start = preferredTagColor(tag) - 1
    let slot = start
    for (let i = 0; i < TAG_PALETTE_SIZE; i++) {
      const candidate = (start + i) % TAG_PALETTE_SIZE
      if (uses[candidate] === lap) {
        slot = candidate
        break
      }
    }
    out.set(tag, { index: (slot + 1) as ChartIndex, dashed: lap > 0 })
    uses[slot] = (uses[slot] ?? 0) + 1
  }
  return out
}

/** The assigned colour of `tag`, or its preferred one when it is not in `map`. */
export function tagColorIndexOf(
  map: ReadonlyMap<string, TagColor>,
  tag: string,
): ChartIndex {
  return map.get(tag)?.index ?? preferredTagColor(tag)
}
