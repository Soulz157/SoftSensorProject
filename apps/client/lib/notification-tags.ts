/**
 * A list of tags inside a notification's Reason or Frozen text, written one
 * per line by the server as `lead\n• TAG_A\n• TAG_B\ntail`. Mirrors
 * `apps/backend/src/lib/notification-tags.ts` (`readTagBlock`) — keep the two
 * in step. Text with no "• " lines (a plain sentence, or a notification from
 * before tag lists existed) is not a block and renders as it always did.
 */
export const TAG_BULLET = '• '

export interface TagBlock {
  /** The sentence before the tags. */
  lead: string
  tags: string[]
  /** What follows the list ("Re-save the dataset, then retrain."), if any. */
  tail: string | null
}

export function readTagBlock(text: string): TagBlock | null {
  const lines = text.split('\n')
  const first = lines.findIndex(l => l.startsWith(TAG_BULLET))
  if (first < 0) return null
  let last = first
  const tags: string[] = []
  for (let i = first; i < lines.length; i++) {
    const line = lines[i] ?? ''
    if (line.startsWith(TAG_BULLET)) {
      const tag = line.slice(TAG_BULLET.length).trim()
      if (tag) tags.push(tag)
      last = i
    } else if (line.trim() !== '') {
      break
    }
  }
  const clean = (ls: string[]) => ls.join('\n').trim()
  const tail = clean(lines.slice(last + 1))
  return {
    lead: clean(lines.slice(0, first)),
    tags,
    tail: tail === '' ? null : tail,
  }
}
