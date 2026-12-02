/**
 * A list of tags inside a notification message, written one per line so every
 * channel (Teams card, e-mail, the bell) can draw it as a list instead of a
 * 21-name comma sentence.
 *
 * The message body stays plain text — `Reason: <lead>\n• TAG_A\n• TAG_B\n<tail>`
 * — so it still reads correctly anywhere that shows it raw (the e-mail's
 * text part, a phone preview, an older client). Each renderer recognises the
 * "• " lines and lays them out as it can: a grid in Teams and e-mail, chips in
 * the bell. A message from before this existed has no bullet lines and renders
 * exactly as it did.
 */

/** The marker a tag line starts with. */
export const TAG_BULLET = '• ';

export interface TagBlock {
  /** The sentence before the tags ("PI returned no reading for …:"). */
  lead: string;
  tags: string[];
  /** What follows the list ("Re-save the dataset, then retrain."), if any. */
  tail: string | null;
}

/** `lead`, then one "• tag" line each, then `tail` — the stored text form. */
export function writeTagBlock(
  lead: string,
  tags: readonly string[],
  tail?: string | null,
): string {
  return [
    lead,
    ...tags.map((t) => `${TAG_BULLET}${t}`),
    ...(tail ? [tail] : []),
  ]
    .join('\n')
    .trim();
}

/**
 * The inverse. Returns null when the text has no tag lines — a plain
 * sentence, or a message written before tag lists existed — so the caller
 * keeps its old rendering. Lines before the first bullet are the lead, lines
 * after the last are the tail; a blank line is ignored.
 */
export function readTagBlock(text: string): TagBlock | null {
  const lines = text.split('\n');
  const first = lines.findIndex((l) => l.startsWith(TAG_BULLET));
  if (first < 0) return null;
  let last = first;
  const tags: string[] = [];
  for (let i = first; i < lines.length; i++) {
    const line = lines[i];
    if (line.startsWith(TAG_BULLET)) {
      const tag = line.slice(TAG_BULLET.length).trim();
      if (tag) tags.push(tag);
      last = i;
    } else if (line.trim() !== '') {
      break;
    }
  }
  const clean = (ls: string[]) => ls.join('\n').trim();
  const tail = clean(lines.slice(last + 1));
  return {
    lead: clean(lines.slice(0, first)),
    tags,
    tail: tail === '' ? null : tail,
  };
}

/** Splits `tags` into `columns` runs of near-equal length, in reading order
 *  down each column (a..g | h..n | o..u), which is how a long list scans. */
export function inColumns<T>(items: readonly T[], columns: number): T[][] {
  const n = Math.max(1, Math.min(columns, items.length || 1));
  const rows = Math.ceil(items.length / n);
  return Array.from({ length: n }, (_, c) =>
    items.slice(c * rows, (c + 1) * rows),
  ).filter((col) => col.length > 0);
}
