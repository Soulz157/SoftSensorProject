import type {
  DailyNow,
  DailySummaryData,
  DailySummaryRow,
  DailyWorst,
} from './notification-daily-summary';

/**
 * The Summary tab's periods: a calendar Day, ISO Week (Monday–Sunday),
 * calendar Month or calendar Year, in plant-local dates (`YYYY-MM-DD`). Week,
 * Month and Year are aggregations of the daily snapshots the 08:00 sweep
 * writes (`DailySummarySnapshot`) — no other store. Pure: no I/O, no clock
 * (the caller passes "today").
 */
export const SUMMARY_PERIODS = ['day', 'week', 'month', 'year'] as const;
export type SummaryPeriod = (typeof SUMMARY_PERIODS)[number];

export const SUMMARY_STATUSES = [
  'all',
  'open',
  'recovered',
  'critical',
] as const;
export type SummaryStatus = (typeof SUMMARY_STATUSES)[number];

export const SUMMARY_SORTS = ['open', 'worst', 'alerts', 'name'] as const;
export type SummarySort = (typeof SUMMARY_SORTS)[number];

export const LOCAL_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];
const MONTHS_LONG = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];
const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const DAY_MS = 86_400_000;

/** A plant-local date as a UTC-midnight timestamp (dates only, no zone). */
function toMs(localDate: string): number {
  const [y, m, d] = localDate.split('-').map(Number);
  return Date.UTC(y ?? 1970, (m ?? 1) - 1, d ?? 1);
}
function fromMs(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}
const addDays = (localDate: string, n: number) =>
  fromMs(toMs(localDate) + n * DAY_MS);
const parts = (localDate: string) => {
  const d = new Date(toMs(localDate));
  return { y: d.getUTCFullYear(), m: d.getUTCMonth(), d: d.getUTCDate() };
};

/** Whether `value` is a real calendar date (2026-02-31 is not). */
export function isLocalDate(value: string): boolean {
  if (!LOCAL_DATE_RE.test(value)) return false;
  return fromMs(toMs(value)) === value;
}

export interface PeriodBucket {
  /** What the bucket is called on a chart axis: "Mon 9", "14", "Mar". */
  label: string;
  from: string;
  to: string;
}

export interface PeriodRange {
  period: SummaryPeriod;
  /** First and last day, inclusive. */
  from: string;
  to: string;
  /** "17 Nov 2026", "9 – 15 Nov 2026", "November 2026", "2026". */
  label: string;
  /** An anchor inside the previous / next period. */
  prev: string;
  next: string;
  days: number;
  /** Chart buckets: none for a day, a day each for a week or month, a month
   *  each for a year. */
  buckets: PeriodBucket[];
}

const dayLabel = (localDate: string) => {
  const p = parts(localDate);
  return `${p.d} ${MONTHS[p.m]} ${p.y}`;
};

/** The calendar period of `period` that contains `anchor`. */
export function periodRange(
  period: SummaryPeriod,
  anchor: string,
): PeriodRange {
  const { y, m } = parts(anchor);
  if (period === 'day') {
    return {
      period,
      from: anchor,
      to: anchor,
      label: dayLabel(anchor),
      prev: addDays(anchor, -1),
      next: addDays(anchor, 1),
      days: 1,
      buckets: [],
    };
  }
  if (period === 'week') {
    // ISO week: Monday first. getUTCDay(): Sunday 0 … Saturday 6.
    const dow = (new Date(toMs(anchor)).getUTCDay() + 6) % 7;
    const from = addDays(anchor, -dow);
    const to = addDays(from, 6);
    const a = parts(from);
    const b = parts(to);
    const label =
      a.y !== b.y
        ? `${a.d} ${MONTHS[a.m]} ${a.y} – ${b.d} ${MONTHS[b.m]} ${b.y}`
        : a.m !== b.m
          ? `${a.d} ${MONTHS[a.m]} – ${b.d} ${MONTHS[b.m]} ${b.y}`
          : `${a.d} – ${b.d} ${MONTHS[b.m]} ${b.y}`;
    return {
      period,
      from,
      to,
      label,
      prev: addDays(from, -7),
      next: addDays(from, 7),
      days: 7,
      buckets: Array.from({ length: 7 }, (_, i) => {
        const d = addDays(from, i);
        return { label: `${WEEKDAYS[i]} ${parts(d).d}`, from: d, to: d };
      }),
    };
  }
  if (period === 'month') {
    const from = fromMs(Date.UTC(y, m, 1));
    const to = fromMs(Date.UTC(y, m + 1, 0));
    const days = parts(to).d;
    return {
      period,
      from,
      to,
      label: `${MONTHS_LONG[m]} ${y}`,
      prev: fromMs(Date.UTC(y, m - 1, 1)),
      next: fromMs(Date.UTC(y, m + 1, 1)),
      days,
      buckets: Array.from({ length: days }, (_, i) => {
        const d = addDays(from, i);
        return { label: String(i + 1), from: d, to: d };
      }),
    };
  }
  const from = `${y}-01-01`;
  const to = `${y}-12-31`;
  return {
    period,
    from,
    to,
    label: String(y),
    prev: `${y - 1}-01-01`,
    next: `${y + 1}-01-01`,
    days: Math.round((toMs(to) - toMs(from)) / DAY_MS) + 1,
    buckets: Array.from({ length: 12 }, (_, i) => ({
      label: MONTHS[i] ?? '',
      from: fromMs(Date.UTC(y, i, 1)),
      to: fromMs(Date.UTC(y, i + 1, 0)),
    })),
  };
}

/** Index of the bucket a day falls in, or -1 (a day period has none). */
export function bucketIndex(range: PeriodRange, localDate: string): number {
  return range.buckets.findIndex(
    (b) => localDate >= b.from && localDate <= b.to,
  );
}

export interface SummaryRow {
  modelId: string;
  model: string;
  /** Worst status reached in the period. */
  worst: DailyWorst;
  /** Alert / warning / frozen events, summed over the period. */
  alerts: number;
  /** How many of the period's days it alerted on. */
  daysAlerted: number;
  /** Its status when it last alerted (the day snapshot's "now"). */
  lastStatus: DailyNow;
  lastAlertAt: string;
  reason: string;
  worstInput: string | null;
  outOfRangePct: number | null;
  outOfRangeBand: DailySummaryRow['outOfRangeBand'];
  sdRatio: number | null;
  sdBand: DailySummaryRow['sdBand'];
  /** Alerts per chart bucket (empty for a day). */
  trend: number[];
}

export interface SummaryKpi {
  watched: number;
  alerted: number;
  stillOpen: number;
  recovered: number;
  reachedCritical: number;
}

export interface PeriodSummary {
  rows: SummaryRow[];
  kpi: SummaryKpi;
  /** Days with a snapshot, of the period's days up to today. */
  coverage: { daysWithData: number; days: number };
  /** Distinct models alerting per bucket. */
  chart: number[];
  legend: DailySummaryData['legend'] | null;
}

const WORST_RANK: Record<DailyWorst, number> = {
  alert: 2,
  frozen: 1,
  warning: 0,
};
const OPEN: ReadonlySet<DailyNow> = new Set<DailyNow>([
  'alert',
  'warning',
  'frozen',
]);

/** Days of `range` that have already happened, as of `today`. */
export function elapsedDays(range: PeriodRange, today: string): number {
  if (today < range.from) return 0;
  const end = today < range.to ? today : range.to;
  return Math.round((toMs(end) - toMs(range.from)) / DAY_MS) + 1;
}

/**
 * One workspace's period: its daily snapshots merged per model. A model's
 * status and figures come from its LATEST appearance (the day it last
 * alerted); "still open" means it was still alerting then — a model that
 * stopped alerting simply has no later row.
 */
export function aggregateSnapshots(
  snaps: ReadonlyArray<{ localDate: string; data: DailySummaryData }>,
  range: PeriodRange,
  today: string,
): PeriodSummary {
  const inRange = snaps
    .filter((s) => s.localDate >= range.from && s.localDate <= range.to)
    .sort((a, b) => a.localDate.localeCompare(b.localDate));
  const byModel = new Map<string, SummaryRow>();
  const perBucket = range.buckets.map(() => new Set<string>());
  let watched = 0;

  for (const snap of inRange) {
    watched = Math.max(watched, snap.data.kpi.watched);
    const bi = bucketIndex(range, snap.localDate);
    for (const r of snap.data.rows) {
      if (bi >= 0) perBucket[bi]?.add(r.modelId);
      const prev = byModel.get(r.modelId);
      if (!prev) {
        const trend = range.buckets.map(() => 0);
        if (bi >= 0) trend[bi] = r.alerts;
        byModel.set(r.modelId, {
          modelId: r.modelId,
          model: r.model,
          worst: r.worst,
          alerts: r.alerts,
          daysAlerted: 1,
          lastStatus: r.now,
          lastAlertAt: r.lastAlertAt,
          reason: r.reason,
          worstInput: r.worstInput,
          outOfRangePct: r.outOfRangePct,
          outOfRangeBand: r.outOfRangeBand,
          sdRatio: r.sdRatio,
          sdBand: r.sdBand,
          trend,
        });
        continue;
      }
      prev.alerts += r.alerts;
      prev.daysAlerted += 1;
      if (WORST_RANK[r.worst] > WORST_RANK[prev.worst]) prev.worst = r.worst;
      if (bi >= 0) prev.trend[bi] = (prev.trend[bi] ?? 0) + r.alerts;
      // Snapshots run oldest first: a later day's row is the latest word.
      if (r.lastAlertAt >= prev.lastAlertAt) {
        Object.assign(prev, {
          model: r.model,
          lastStatus: r.now,
          lastAlertAt: r.lastAlertAt,
          reason: r.reason,
          worstInput: r.worstInput,
          outOfRangePct: r.outOfRangePct,
          outOfRangeBand: r.outOfRangeBand,
          sdRatio: r.sdRatio,
          sdBand: r.sdBand,
        });
      }
    }
  }

  const rows = [...byModel.values()];
  return {
    rows,
    kpi: {
      watched,
      alerted: rows.length,
      stillOpen: rows.filter((r) => OPEN.has(r.lastStatus)).length,
      recovered: rows.filter((r) => r.lastStatus === 'normal').length,
      reachedCritical: rows.filter((r) => r.worst === 'alert').length,
    },
    coverage: {
      daysWithData: inRange.length,
      days: elapsedDays(range, today),
    },
    chart: perBucket.map((s) => s.size),
    legend: inRange.at(-1)?.data.legend ?? null,
  };
}

/** Several workspaces' periods as one (the global page's cards and chart). */
export function sumSummaries(
  list: ReadonlyArray<Pick<PeriodSummary, 'kpi' | 'chart'>>,
  buckets: number,
): Pick<PeriodSummary, 'kpi' | 'chart'> {
  const kpi: SummaryKpi = {
    watched: 0,
    alerted: 0,
    stillOpen: 0,
    recovered: 0,
    reachedCritical: 0,
  };
  const chart = Array.from({ length: buckets }, () => 0);
  for (const s of list) {
    for (const k of Object.keys(kpi) as (keyof SummaryKpi)[]) {
      kpi[k] += s.kpi[k];
    }
    s.chart.forEach((v, i) => (chart[i] = (chart[i] ?? 0) + v));
  }
  return { kpi, chart };
}

export interface RowQuery {
  status?: SummaryStatus;
  q?: string;
  modelIds?: readonly string[];
  sort?: SummarySort;
  page?: number;
  limit?: number;
}

/** The rows a reader asked for: filtered, sorted, then one page of them. */
export function filterSortPage(
  rows: readonly SummaryRow[],
  query: RowQuery,
): { rows: SummaryRow[]; total: number } {
  const q = query.q?.trim().toLowerCase() ?? '';
  const ids = query.modelIds?.length ? new Set(query.modelIds) : null;
  const kept = rows.filter((r) => {
    if (ids && !ids.has(r.modelId)) return false;
    if (q && !r.model.toLowerCase().includes(q)) return false;
    switch (query.status ?? 'all') {
      case 'open':
        return OPEN.has(r.lastStatus);
      case 'recovered':
        return r.lastStatus === 'normal';
      case 'critical':
        return r.worst === 'alert';
      default:
        return true;
    }
  });
  const byName = (a: SummaryRow, b: SummaryRow) =>
    a.model.localeCompare(b.model);
  const sort = query.sort ?? 'open';
  kept.sort((a, b) => {
    if (sort === 'name') return byName(a, b);
    if (sort === 'alerts') return b.alerts - a.alerts || byName(a, b);
    if (sort === 'worst') {
      return (
        WORST_RANK[b.worst] - WORST_RANK[a.worst] ||
        b.alerts - a.alerts ||
        byName(a, b)
      );
    }
    return (
      Number(OPEN.has(b.lastStatus)) - Number(OPEN.has(a.lastStatus)) ||
      WORST_RANK[b.worst] - WORST_RANK[a.worst] ||
      b.alerts - a.alerts ||
      byName(a, b)
    );
  });
  const limit = Math.max(1, Math.min(query.limit ?? 25, 100));
  const page = Math.max(1, query.page ?? 1);
  return {
    rows: kept.slice((page - 1) * limit, page * limit),
    total: kept.length,
  };
}
