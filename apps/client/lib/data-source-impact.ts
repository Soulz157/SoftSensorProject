import type {
  DataSourceCheck,
  DataSourceImpact,
  ImpactTag,
  TagCheck,
} from '@/services/data-sources'
import type {
  DataSourceHealth,
  DataSourceHealthRow,
} from '@/lib/data-source-health'
import { isDataSourceProblem } from '@/lib/data-source-health'

/**
 * Display rules for the data source impact view: which tags a source
 * supplies, which models each one hits, and what a live check found. Pure.
 *
 * Colour rules (DESIGN_SYSTEM.md): a tag that is Bad, stale or frozen is a
 * DATA problem, so purple; red stays for model/equipment status and is not
 * used here. "Questionable" is amber (a warning), Good green, no answer grey.
 */

/** What is wrong with a tag, worst first; null when nothing is known to be. */
export type TagProblem = 'bad' | 'stale' | 'frozen' | 'questionable' | 'unknown'

export interface ImpactRow extends ImpactTag {
  /** This tag's live check result, once a check has run. */
  live: TagCheck | null
  problem: TagProblem | null
}

const PROBLEM_RANK: Record<TagProblem, number> = {
  bad: 0,
  stale: 1,
  frozen: 2,
  questionable: 3,
  unknown: 4,
}

/** Worst thing known about one tag: a live check first, else monitoring's
 *  own "frozen". A live Good tag with a frozen model is still frozen. */
export function tagProblem(
  tag: ImpactTag,
  live: TagCheck | null,
): TagProblem | null {
  if (live?.status === 'Bad') return 'bad'
  if (live?.stale) return 'stale'
  if (tag.frozenIn.length > 0) return 'frozen'
  if (live?.status === 'Questionable') return 'questionable'
  if (live?.status === 'UNKNOWN') return 'unknown'
  return null
}

/** The tags with their live result and problem folded in. */
export function buildRows(
  impact: DataSourceImpact | null,
  check: DataSourceCheck | null,
): ImpactRow[] {
  if (!impact) return []
  const byTag = new Map((check?.tags ?? []).map(t => [t.tag, t] as const))
  return impact.tags.map(t => {
    const live = byTag.get(t.tag) ?? null
    return { ...t, live, problem: tagProblem(t, live) }
  })
}

export interface RowFilters {
  search: string
  /** Problems first, worst at the top (otherwise the server's order: most
   *  exposed first). */
  problemsFirst: boolean
}

export function filterRows(
  rows: readonly ImpactRow[],
  { search, problemsFirst }: RowFilters,
): ImpactRow[] {
  const q = search.trim().toLowerCase()
  const kept = q
    ? rows.filter(
        r =>
          r.tag.toLowerCase().includes(q) ||
          [...r.running, ...r.trainedOn].some(m =>
            m.name.toLowerCase().includes(q),
          ),
      )
    : [...rows]
  if (!problemsFirst) return kept
  // Stable: ties keep the server's exposure order.
  return kept
    .map((r, i) => ({ r, i }))
    .sort(
      (a, b) =>
        (a.r.problem === null ? 99 : PROBLEM_RANK[a.r.problem]) -
          (b.r.problem === null ? 99 : PROBLEM_RANK[b.r.problem]) || a.i - b.i,
    )
    .map(x => x.r)
}

const plural = (n: number, one: string, many = `${one}s`) =>
  `${n} ${n === 1 ? one : many}`

/** "18 tags · 5 running models · 2 trained on". */
export function impactSummary(totals: DataSourceImpact['totals']): string {
  return [
    plural(totals.tags, 'tag'),
    plural(totals.runningModels, 'running model'),
    `${totals.trainedOnModels} trained on`,
  ].join(' · ')
}

/**
 * "If this tag fails" in one phrase: running models first (hit now), then
 * trained-on (hit at retrain). The hidden ones are in the number.
 */
export function impactPhrase(tag: ImpactTag): string {
  const running = tag.running.length + tag.hiddenRunning
  const trained = tag.trainedOn.length + tag.hiddenTrainedOn
  if (running === 0 && trained === 0) return 'No model uses this tag'
  const parts: string[] = []
  if (running > 0) parts.push(`${plural(running, 'running model')} hit now`)
  if (trained > 0) parts.push(`${plural(trained, 'model')} at retrain`)
  return parts.join(' · ')
}

/** The source's own verdict, from the health rows the page already has: a
 *  problem in ANY workspace wins, else the first row. null without one. */
export function healthForSource(
  rows: readonly DataSourceHealthRow[] | null,
  sourceId: string,
): DataSourceHealth | null {
  const mine = (rows ?? []).filter(r => r.id === sourceId)
  return (
    mine.find(r => isDataSourceProblem(r.health))?.health ??
    mine[0]?.health ??
    null
  )
}

/** "3 min ago", from an ISO time; '' when unreadable. */
export function ageLabel(iso: string | null, now: number): string {
  if (!iso) return ''
  const at = Date.parse(iso)
  if (!Number.isFinite(at)) return ''
  const mins = Math.max(0, Math.round((now - at) / 60_000))
  if (mins < 1) return 'just now'
  if (mins < 60) return `${mins} min ago`
  const hours = Math.floor(mins / 60)
  if (hours < 48) return `${hours} h ago`
  return `${Math.floor(hours / 24)} d ago`
}

/** Whether a live check can run for this source type (PI only). */
export function canCheckLive(type: string): boolean {
  return type === 'aveva'
}

/** The note for running models whose tag list is not recorded (so the tag
 *  table cannot include them); null when there are none. */
export function unlistedModelsNote(count: number): string | null {
  if (count <= 0) return null
  return count === 1
    ? '1 running model reads this source but its tag list isn’t recorded, so the tags below can’t include it.'
    : `${count} running models read this source but their tag lists aren’t recorded, so the tags below can’t include them.`
}
