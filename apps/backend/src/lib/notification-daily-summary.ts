import {
  outOfRangeBandFor,
  parseMetrics,
  sdBandFor,
  shortReason,
  statusWord,
  type DigestBand,
  type DigestStatusWord,
  type DigestThresholds,
} from './notification-digest';

/**
 * Daily summary for Teams / e-mail (Layer 1): which models alerted in the
 * last 24 h, how bad it got, and where each one is NOW — sent once a day per
 * subscribed channel. Pure derivation, no I/O: the caller passes the window's
 * `NotificationEvent` rows and the current `ModelAlertState` rows, the same
 * persisted state the realtime digest reads (`notification-digest.ts`).
 */

/** Channel subscription key — opt-in per channel like any other event. */
export const DAILY_SUMMARY_EVENT = 'DAILY_SUMMARY';

/** The monitoring events that count as "alerted". Deploy / retrain failures
 *  have their own immediate notifications and are not health readings. */
export const DAILY_PROBLEM_KINDS = [
  'MONITORING_ALERT',
  'MONITORING_WARNING',
  'SENSOR_FROZEN',
] as const;

export type DailyWorst = 'alert' | 'frozen' | 'warning';
/** Where the model is now; `null` when it has no recorded state. */
export type DailyNow = DigestStatusWord | 'normal' | null;

export interface DailyModelInput {
  modelId: string;
  modelName: string;
}

export interface DailyEventInput {
  modelId: string;
  kind: string;
  reason: string | null;
  createdAt: Date;
}

export interface DailyStateInput {
  modelId: string;
  status: string;
  metrics: unknown;
}

export interface DailySummaryRow {
  modelId: string;
  model: string;
  /** Worst status the model reached in the window. */
  worst: DailyWorst;
  /** How many alert / warning / frozen events it raised. */
  alerts: number;
  now: DailyNow;
  /** Cause of its most recent problem event. */
  reason: string;
  lastAlertAt: string;
  worstInput: string | null;
  outOfRangePct: number | null;
  outOfRangeBand: DigestBand | null;
  sdRatio: number | null;
  sdBand: DigestBand | null;
}

export interface DailySummaryKpi {
  /** Models the channel watches. */
  watched: number;
  /** Models with at least one problem event in the window. */
  alerted: number;
  /** Of those, still alert / warning / frozen now. */
  stillOpen: number;
  /** Of those, back to normal now. */
  recovered: number;
  /** Of those, reached critical (alert) at some point. */
  reachedCritical: number;
}

export interface DailySummaryData {
  workspaceName: string;
  windowStart: string;
  windowEnd: string;
  kpi: DailySummaryKpi;
  rows: DailySummaryRow[];
  legend: DigestThresholds;
}

const WORST_FOR_KIND: Record<string, DailyWorst> = {
  MONITORING_ALERT: 'alert',
  SENSOR_FROZEN: 'frozen',
  MONITORING_WARNING: 'warning',
};
const WORST_RANK: Record<DailyWorst, number> = {
  alert: 2,
  frozen: 1,
  warning: 0,
};
const OPEN: ReadonlySet<DailyNow> = new Set(['alert', 'warning', 'frozen']);

function nowStatus(state: DailyStateInput | undefined): DailyNow {
  if (!state) return null;
  const m = parseMetrics(state.metrics);
  return statusWord(state.status, m?.statusWord ?? null) ?? 'normal';
}

export function buildDailySummaryData(input: {
  workspaceName: string;
  models: DailyModelInput[];
  events: DailyEventInput[];
  states: DailyStateInput[];
  legend: DigestThresholds;
  windowStart: Date;
  windowEnd: Date;
}): DailySummaryData {
  const names = new Map(input.models.map((m) => [m.modelId, m.modelName]));
  const states = new Map(input.states.map((s) => [s.modelId, s]));

  const byModel = new Map<string, DailyEventInput[]>();
  for (const e of input.events) {
    if (!WORST_FOR_KIND[e.kind] || !names.has(e.modelId)) continue;
    byModel.set(e.modelId, [...(byModel.get(e.modelId) ?? []), e]);
  }

  const rows: DailySummaryRow[] = [];
  for (const [modelId, events] of byModel) {
    const worst = events.reduce<DailyWorst>((w, e) => {
      const k = WORST_FOR_KIND[e.kind];
      return WORST_RANK[k] > WORST_RANK[w] ? k : w;
    }, 'warning');
    const latest = events.reduce((a, b) => (b.createdAt > a.createdAt ? b : a));
    const state = states.get(modelId);
    const m = parseMetrics(state?.metrics);
    const now = nowStatus(state);
    const oor = now === 'frozen' ? null : (m?.maxOutOfRangePct ?? null);
    rows.push({
      modelId,
      model: names.get(modelId) ?? modelId,
      worst,
      alerts: events.length,
      now,
      reason:
        latest.kind === 'SENSOR_FROZEN' ? 'Frozen' : shortReason(latest.reason),
      lastAlertAt: latest.createdAt.toISOString(),
      worstInput: now === 'frozen' ? null : (m?.worstColumn ?? null),
      outOfRangePct: oor,
      outOfRangeBand: outOfRangeBandFor(oor, input.legend),
      sdRatio: m?.sdRatio ?? null,
      sdBand: sdBandFor(
        m?.sdRatio ?? null,
        m?.warnSd ?? null,
        m?.criticalSd ?? null,
        m?.sdStatus ?? null,
      ),
    });
  }

  // Still-open problems first, then the worst, then the noisiest.
  rows.sort(
    (a, b) =>
      Number(OPEN.has(b.now)) - Number(OPEN.has(a.now)) ||
      WORST_RANK[b.worst] - WORST_RANK[a.worst] ||
      b.alerts - a.alerts ||
      a.model.localeCompare(b.model),
  );

  return {
    workspaceName: input.workspaceName,
    windowStart: input.windowStart.toISOString(),
    windowEnd: input.windowEnd.toISOString(),
    kpi: {
      watched: input.models.length,
      alerted: rows.length,
      stillOpen: rows.filter((r) => OPEN.has(r.now)).length,
      recovered: rows.filter((r) => r.now === 'normal').length,
      reachedCritical: rows.filter((r) => r.worst === 'alert').length,
    },
    rows,
    legend: input.legend,
  };
}
