import type { DigestThresholds } from '@/lib/notification-digest';
import {
  diagnose,
  playbookFor,
  type DiagnosisResult,
  type HealthCategory,
  type HealthEvidence,
  type Playbook,
} from '@/lib/notification-playbook';

/**
 * MODEL-HEALTH-TIMELINE. Turns one model's notification events into the
 * story a reader needs: one row per EPISODE (from the moment monitoring left
 * normal until it came back), not one row per transition, and a run of
 * identical discrete events (nine "no inference window" alerts, five failed
 * deploy checks) folded into one row with a count. Pure.
 */

export interface TimelineEventInput {
  id: string;
  kind: string;
  severity: string;
  fromStatus: string | null;
  toStatus: string | null;
  reason: string | null;
  createdAt: Date;
  headline: string;
  hint: string | null;
  evidence: HealthEvidence | null;
}

export interface TimelineEntry {
  id: string;
  type: 'episode' | 'event';
  /** The event kind for a discrete row; the latest problem kind for an
   *  episode. */
  kind: string;
  category: HealthCategory;
  /** Worst severity seen in the row. */
  severity: string;
  startedAt: string;
  /** Latest event in the row (the recovery, for a closed episode). */
  lastAt: string;
  /** Episodes only: still not back to normal. */
  open: boolean;
  /** How many occurrences the row stands for (folded repeats). */
  occurrences: number;
  headline: string;
  hint: string | null;
  /** Episodes only: the statuses passed through, consecutive repeats
   *  removed — e.g. warning → alert → warning → normal. */
  statusPath: string[];
  /** MODEL-HEALTH-V2. The event ids that opened each episode folded into
   *  this row, oldest first — what acknowledgements and notes key on. The
   *  last one is the episode that is open, when the row is open. */
  episodeIds: string[];
  reasons: string[];
  playbook: Playbook;
  /** Peak numbers across the row (highest residual, highest out-of-range
   *  share), from events that stored evidence. Null for older events. */
  evidence: HealthEvidence | null;
  diagnosis: DiagnosisResult | null;
}

/** Events that move the monitoring status — they open and close episodes. */
const MONITORING_KINDS = new Set([
  'MONITORING_ALERT',
  'MONITORING_WARNING',
  'MONITORING_RECOVERED',
  'SENSOR_FROZEN',
]);

const SEVERITY_RANK: Record<string, number> = {
  INFO: 0,
  WARNING: 1,
  CRITICAL: 2,
};

/** Closed episodes of the same reason this close together are chatter. */
const CHATTER_GAP_MS = 6 * 3_600_000;
/** Identical discrete problem events this close together fold into one row. */
const REPEAT_GAP_MS = 24 * 3_600_000;

const worse = (a: string, b: string) =>
  (SEVERITY_RANK[b] ?? 0) > (SEVERITY_RANK[a] ?? 0) ? b : a;

const RESIDUAL_RANK = { UNKNOWN: 0, OK: 1, WARN: 2, ALERT: 3 } as const;
type ResidualStatusKey = keyof typeof RESIDUAL_RANK;
function worseResidual(
  a: ResidualStatusKey | null,
  b: ResidualStatusKey | null,
): ResidualStatusKey | null {
  if (a === null) return b;
  if (b === null) return a;
  return RESIDUAL_RANK[b] > RESIDUAL_RANK[a] ? b : a;
}

function peakEvidence(
  a: HealthEvidence | null,
  b: HealthEvidence | null,
): HealthEvidence | null {
  if (!a) return b;
  if (!b) return a;
  const max = (x: number | null, y: number | null) =>
    x === null ? y : y === null ? x : Math.max(x, y);
  const bWorse = (b.maxOutOfRangePct ?? -1) > (a.maxOutOfRangePct ?? -1);
  return {
    worstColumn: bWorse ? b.worstColumn : (a.worstColumn ?? b.worstColumn),
    maxOutOfRangePct: max(a.maxOutOfRangePct, b.maxOutOfRangePct),
    sdRatio: max(a.sdRatio, b.sdRatio),
    sdStatus: worseResidual(a.sdStatus ?? null, b.sdStatus ?? null),
    warnSd: b.warnSd ?? a.warnSd,
    criticalSd: b.criticalSd ?? a.criticalSd,
    frozenColumns: [...new Set([...a.frozenColumns, ...b.frozenColumns])],
  };
}

type Row = Omit<TimelineEntry, 'diagnosis'>;

interface Draft {
  entry: Row;
  startMs: number;
  lastMs: number;
}

function fromEvent(e: TimelineEventInput, type: Row['type']): Draft {
  const at = e.createdAt.toISOString();
  const playbook = playbookFor(e);
  return {
    startMs: e.createdAt.getTime(),
    lastMs: e.createdAt.getTime(),
    entry: {
      id: e.id,
      type,
      kind: e.kind,
      category: playbook.category,
      severity: e.severity,
      startedAt: at,
      lastAt: at,
      open: type === 'episode',
      occurrences: 1,
      headline: e.headline,
      hint: e.hint,
      statusPath:
        type === 'episode'
          ? [e.fromStatus ?? 'normal', e.toStatus ?? 'unknown']
          : [],
      reasons: e.reason ? [e.reason] : [],
      episodeIds: type === 'episode' ? [e.id] : [],
      playbook,
      evidence: e.evidence,
    },
  };
}

function pushStatus(path: string[], status: string | null) {
  if (status && path[path.length - 1] !== status) path.push(status);
}

/** The reason an episode's playbook was taken from (its latest problem). */
const primaryReason = (d: Draft) =>
  d.entry.reasons[d.entry.reasons.length - 1] ?? d.entry.kind;

/** Adds `e` (a monitoring event) to the open episode. True when it closed. */
function extendEpisode(open: Draft, e: TimelineEventInput): boolean {
  const o = open.entry;
  pushStatus(o.statusPath, e.toStatus);
  o.lastAt = e.createdAt.toISOString();
  open.lastMs = e.createdAt.getTime();
  o.severity = worse(o.severity, e.severity);
  o.evidence = peakEvidence(o.evidence, e.evidence);
  if (e.reason && !o.reasons.includes(e.reason)) o.reasons.push(e.reason);
  if (e.toStatus === 'normal') {
    o.open = false;
    return true;
  }
  // The row reads as its LATEST problem: what is true now.
  o.kind = e.kind;
  o.headline = e.headline;
  o.hint = e.hint;
  o.playbook = playbookFor(e);
  o.category = o.playbook.category;
  return false;
}

function canFold(prev: Draft, d: Draft): boolean {
  const gap = d.startMs - prev.lastMs;
  if (prev.entry.type === 'episode' && d.entry.type === 'episode') {
    return (
      !prev.entry.open &&
      primaryReason(prev) === primaryReason(d) &&
      gap <= CHATTER_GAP_MS
    );
  }
  return (
    prev.entry.type === 'event' &&
    d.entry.type === 'event' &&
    prev.entry.kind === d.entry.kind &&
    // Plain activity (started, stopped) stays one row each; anything with
    // something to do — a failed check, a failed retrain — folds.
    (prev.entry.category !== 'activity' ||
      prev.entry.playbook.action !== null) &&
    gap <= REPEAT_GAP_MS
  );
}

function fold(prev: Draft, d: Draft) {
  const p = prev.entry;
  p.occurrences += d.entry.occurrences;
  p.episodeIds.push(...d.entry.episodeIds);
  p.lastAt = d.entry.lastAt;
  prev.lastMs = d.lastMs;
  p.open = d.entry.open;
  p.severity = worse(p.severity, d.entry.severity);
  p.evidence = peakEvidence(p.evidence, d.entry.evidence);
  for (const s of d.entry.statusPath.slice(1)) pushStatus(p.statusPath, s);
}

/**
 * `events` in any order; returns rows newest first. `thresholds` grade the
 * stored evidence for the diagnosis line.
 */
export function buildHealthTimeline(
  events: readonly TimelineEventInput[],
  thresholds: DigestThresholds,
): TimelineEntry[] {
  const asc = [...events].sort(
    (a, b) => a.createdAt.getTime() - b.createdAt.getTime(),
  );
  const drafts: Draft[] = [];
  let open: Draft | null = null;

  for (const e of asc) {
    if (!MONITORING_KINDS.has(e.kind)) {
      drafts.push(fromEvent(e, 'event'));
    } else if (open) {
      if (extendEpisode(open, e)) open = null;
    } else if (e.toStatus === 'normal') {
      drafts.push(fromEvent(e, 'event'));
    } else {
      open = fromEvent(e, 'episode');
      drafts.push(open);
    }
  }

  const folded: Draft[] = [];
  for (const d of drafts) {
    const prev = folded[folded.length - 1];
    if (prev && canFold(prev, d)) fold(prev, d);
    else folded.push(d);
  }

  return folded
    .sort((a, b) => b.lastMs - a.lastMs)
    .map((d) => ({
      ...d.entry,
      diagnosis:
        // No verdict while the model is not running: its numbers are stale.
        d.entry.type === 'episode' && d.entry.category !== 'not-running'
          ? diagnose(d.entry.evidence, thresholds)
          : null,
    }));
}
