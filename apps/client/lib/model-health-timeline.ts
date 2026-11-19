import { TIME_RANGES, type TimeRange } from '@/lib/mock-readings'

/**
 * MODEL-HEALTH-TIMELINE. Wire types of
 * `GET /authorized/notifications/models/:id/timeline` and the pure helpers
 * the Monitoring tab's Health section renders with. The meaning of each
 * event (category, trust, action) is decided ONCE on the backend
 * (`lib/notification-playbook.ts`) — this file only labels it.
 */

export type HealthCategory =
  | 'not-running'
  | 'input-data'
  | 'operating-range'
  | 'lab-mismatch'
  | 'activity'

export type ValueTrust = 'none' | 'unreliable' | 'caution' | 'ok'

export interface HealthPlaybook {
  category: HealthCategory
  trust: ValueTrust
  action: string | null
  owner: string | null
}

export interface HealthEvidence {
  worstColumn: string | null
  maxOutOfRangePct: number | null
  sdRatio: number | null
  warnSd: number | null
  criticalSd: number | null
  frozenColumns: string[]
}

export type HealthDiagnosis =
  | 'model-degraded'
  | 'new-operating-regime'
  | 'extrapolating'
  | 'bad-input-data'
  | 'healthy'

export interface HealthDiagnosisResult {
  diagnosis: HealthDiagnosis
  summary: string
  outOfRangeBand: 'ok' | 'warn' | 'crit' | null
  residualBand: 'ok' | 'warn' | 'crit' | null
}

export interface HealthTimelineEntry {
  id: string
  type: 'episode' | 'event'
  kind: string
  category: HealthCategory
  severity: 'INFO' | 'WARNING' | 'CRITICAL'
  startedAt: string
  lastAt: string
  open: boolean
  occurrences: number
  headline: string
  hint: string | null
  statusPath: string[]
  reasons: string[]
  playbook: HealthPlaybook
  evidence: HealthEvidence | null
  diagnosis: HealthDiagnosisResult | null
  /** MODEL-HEALTH-V2. Who owns this episode, what was done, what silenced
   *  it. */
  episodeIds: string[]
  ack: { by: string; at: string } | null
  notes: HealthNote[]
  shelves: HealthShelve[]
}

export interface HealthNote {
  id: string
  by: string
  at: string
  body: string
}

export interface HealthShelve {
  by: string
  at: string
  until: string
  reason: string
  scope: string
  category: string | null
  endReason: string | null
  active: boolean
}

/** MODEL-HEALTH-V2. How the open problem is handled right now. */
export interface HealthHandling {
  ack: { by: string; at: string } | null
  shelve: HealthShelve | null
  maintenance: { by: string; until: string; reason: string } | null
}

export const SHELVE_OPTIONS = [
  { value: '4h', label: '4 h' },
  { value: '12h', label: '12 h (one shift)' },
  { value: '24h', label: '24 h' },
  { value: '3d', label: '3 d' },
  { value: '7d', label: '7 d' },
] as const
export type ShelveDuration = (typeof SHELVE_OPTIONS)[number]['value']
export type ShelveScope = 'CATEGORY' | 'ALL'

export interface HealthNow {
  /** null = normal. */
  statusWord: 'alert' | 'warning' | 'frozen' | 'offline' | null
  since: string | null
  reason: string | null
  playbook: HealthPlaybook | null
  evidence: HealthEvidence | null
  diagnosis: HealthDiagnosisResult | null
  checkedAt: string
}

export interface HealthTimeline {
  now: HealthNow | null
  entries: HealthTimelineEntry[]
  truncated: boolean
  /** The viewer may acknowledge, note and shelve (model-edit rule). */
  canManage: boolean
  /** The open episode an acknowledge / shelve attaches to; null = nothing
   *  to act on. */
  openEpisodeId: string | null
  handling: HealthHandling
}

export const CATEGORY_LABEL: Record<HealthCategory, string> = {
  'not-running': 'Not running',
  'input-data': 'Input data problem',
  'operating-range': 'Outside training range',
  'lab-mismatch': 'Not matching lab',
  activity: 'Activity',
}

export const TRUST_LABEL: Record<ValueTrust, string> = {
  none: 'No value is being produced',
  unreliable: 'Do not rely on the value',
  caution: 'Use the value with caution',
  ok: 'Value can be used',
}

export const DIAGNOSIS_LABEL: Record<HealthDiagnosis, string> = {
  'model-degraded': 'Model has drifted',
  'new-operating-regime': 'New operating regime',
  extrapolating: 'Extrapolating',
  'bad-input-data': 'Bad input data',
  healthy: 'Signals look healthy',
}

export const STATUS_WORD_LABEL: Record<string, string> = {
  normal: 'Normal',
  warning: 'Warning',
  alert: 'Critical',
  frozen: 'Frozen',
  offline: 'Offline',
  unknown: 'Unknown',
}

export type TimelineFilter = 'all' | 'problems' | 'activity'

export function filterEntries(
  entries: readonly HealthTimelineEntry[],
  filter: TimelineFilter,
): HealthTimelineEntry[] {
  if (filter === 'all') return [...entries]
  return entries.filter(e =>
    filter === 'activity'
      ? e.category === 'activity'
      : e.category !== 'activity',
  )
}

const RANGE_MS: Record<TimeRange, number> = {
  '24h': 24 * 3_600_000,
  '7d': 7 * 24 * 3_600_000,
  '1m': 30 * 24 * 3_600_000,
  '1y': 365 * 24 * 3_600_000,
}

/** The smallest Monitoring range that still shows `fromIso`. */
export function rangeCovering(fromIso: string, now: number): TimeRange {
  const age = now - Date.parse(fromIso)
  return TIME_RANGES.find(r => age <= RANGE_MS[r]) ?? '1y'
}

/** "45 min", "3 h", "2 d". */
export function formatSpan(ms: number): string {
  const min = Math.max(0, Math.round(ms / 60_000))
  if (min < 60) return `${min} min`
  const h = Math.round(min / 60)
  if (h < 48) return `${h} h`
  return `${Math.round(h / 24)} d`
}

const one = (v: number) => (Math.round(v * 10) / 10).toString()

/** The numbers behind an alert as short facts, worst first. */
export function evidenceFacts(e: HealthEvidence | null): string[] {
  if (!e) return []
  const facts: string[] = []
  if (e.frozenColumns.length > 0) {
    facts.push(`Not updating: ${e.frozenColumns.join(', ')}`)
  }
  if (e.sdRatio !== null) {
    const band =
      e.warnSd !== null && e.criticalSd !== null
        ? ` (warn ${one(e.warnSd)} / critical ${one(e.criticalSd)})`
        : ''
    facts.push(`Lab residual ${one(e.sdRatio)} SD${band}`)
  }
  if (e.maxOutOfRangePct !== null) {
    facts.push(
      `${e.worstColumn ?? 'Inputs'} outside training range ${one(e.maxOutOfRangePct)}% of the time`,
    )
  }
  return facts
}
