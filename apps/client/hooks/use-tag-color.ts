'use client'

import { useCallback } from 'react'
import { useAtomValue } from 'jotai'
import { chartColorVar } from '@/lib/mock-readings'
import { tagColorIndexOf } from '@/lib/tag-colors'
import { dwTagColorsAtom } from '@/store/dataset-studio'

/** Dash pattern for a tag that repeats a colour another tag already has. */
const REPEAT_DASH = '6 4'

/**
 * A tag's series colour inside the dataset wizard: arranged across the
 * dataset's tags so none repeats while there are ten or fewer. A tag the
 * wizard does not know (a derived feature, a chart outside the wizard) gets
 * its own preferred colour, the same one it always had.
 *
 * `dashOf` is a stroke-dasharray for the tags past the tenth, which reuse a
 * colour and need a second cue; undefined for every other tag.
 */
export function useTagColor() {
  const colors = useAtomValue(dwTagColorsAtom)
  const colorOf = useCallback(
    (tag: string) => chartColorVar(tagColorIndexOf(colors, tag)),
    [colors],
  )
  const dashOf = useCallback(
    (tag: string) => (colors.get(tag)?.dashed ? REPEAT_DASH : undefined),
    [colors],
  )
  return { colorOf, dashOf }
}
