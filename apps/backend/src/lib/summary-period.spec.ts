import type { DailySummaryData } from './notification-daily-summary';
import {
  aggregateSnapshots,
  bucketIndex,
  elapsedDays,
  filterSortPage,
  isLocalDate,
  periodRange,
  sumSummaries,
  type SummaryRow,
} from './summary-period';

describe('periodRange — calendar periods in plant-local dates', () => {
  it('a day is itself, stepping a day each way', () => {
    expect(periodRange('day', '2026-11-17')).toMatchObject({
      from: '2026-11-17',
      to: '2026-11-17',
      label: '17 Nov 2026',
      prev: '2026-11-16',
      next: '2026-11-18',
      days: 1,
      buckets: [],
    });
  });

  it('a week runs Monday to Sunday (ISO), whatever day the anchor is', () => {
    for (const anchor of ['2026-11-16', '2026-11-19', '2026-11-22']) {
      expect(periodRange('week', anchor)).toMatchObject({
        from: '2026-11-16',
        to: '2026-11-22',
        label: '16 – 22 Nov 2026',
        prev: '2026-11-09',
        next: '2026-11-23',
        days: 7,
      });
    }
    expect(
      periodRange('week', '2026-11-17').buckets.map((b) => b.label),
    ).toEqual([
      'Mon 16',
      'Tue 17',
      'Wed 18',
      'Thu 19',
      'Fri 20',
      'Sat 21',
      'Sun 22',
    ]);
  });

  it('a week across a month, and across a year, says so in its label', () => {
    expect(periodRange('week', '2026-10-01').label).toBe('28 Sep – 4 Oct 2026');
    const ny = periodRange('week', '2026-01-01');
    expect(ny).toMatchObject({ from: '2025-12-29', to: '2026-01-04' });
    expect(ny.label).toBe('29 Dec 2025 – 4 Jan 2026');
  });

  it('a month is the calendar month, a day per bucket; February knows leap years', () => {
    expect(periodRange('month', '2026-11-17')).toMatchObject({
      from: '2026-11-01',
      to: '2026-11-30',
      label: 'November 2026',
      prev: '2026-10-01',
      next: '2026-12-01',
      days: 30,
    });
    expect(periodRange('month', '2028-02-10')).toMatchObject({
      to: '2028-02-29',
      days: 29,
    });
    expect(periodRange('month', '2026-02-10').days).toBe(28);
    expect(periodRange('month', '2026-01-31').prev).toBe('2025-12-01');
    expect(periodRange('month', '2026-12-05').next).toBe('2027-01-01');
  });

  it('a year is the calendar year, a month per bucket', () => {
    const r = periodRange('year', '2026-06-15');
    expect(r).toMatchObject({
      from: '2026-01-01',
      to: '2026-12-31',
      label: '2026',
      prev: '2025-01-01',
      next: '2027-01-01',
      days: 365,
    });
    expect(r.buckets).toHaveLength(12);
    expect(r.buckets[1]).toEqual({
      label: 'Feb',
      from: '2026-02-01',
      to: '2026-02-28',
    });
    expect(periodRange('year', '2028-03-01').days).toBe(366);
  });

  it('files a day into its bucket', () => {
    const y = periodRange('year', '2026-01-01');
    expect(bucketIndex(y, '2026-03-31')).toBe(2);
    expect(bucketIndex(periodRange('day', '2026-03-31'), '2026-03-31')).toBe(
      -1,
    );
  });

  it('validates a real calendar date', () => {
    expect(isLocalDate('2026-02-28')).toBe(true);
    expect(isLocalDate('2026-02-31')).toBe(false);
    expect(isLocalDate('2026-2-3')).toBe(false);
    expect(isLocalDate('garbage')).toBe(false);
  });

  it('counts only the days that have happened', () => {
    const m = periodRange('month', '2026-11-01');
    expect(elapsedDays(m, '2026-11-17')).toBe(17);
    expect(elapsedDays(m, '2026-12-05')).toBe(30);
    expect(elapsedDays(m, '2026-10-31')).toBe(0);
  });
});

const row = (
  modelId: string,
  over: Partial<DailySummaryData['rows'][number]> = {},
): DailySummaryData['rows'][number] => ({
  modelId,
  model: `Model ${modelId}`,
  worst: 'warning',
  alerts: 1,
  now: 'warning',
  reason: 'Input outside training range',
  lastAlertAt: '2026-11-10T00:00:00.000Z',
  worstInput: null,
  outOfRangePct: null,
  outOfRangeBand: null,
  sdRatio: null,
  sdBand: null,
  ...over,
});
const snap = (
  localDate: string,
  watched: number,
  rows: DailySummaryData['rows'],
) => ({
  localDate,
  data: {
    workspaceName: 'Plant A',
    windowStart: '',
    windowEnd: '',
    kpi: {
      watched,
      alerted: rows.length,
      stillOpen: 0,
      recovered: 0,
      reachedCritical: 0,
    },
    rows,
    legend: { outOfRangeWarnPct: 5, outOfRangeCriticalPct: 20 },
  },
});

describe('aggregateSnapshots — one workspace over a period', () => {
  const week = periodRange('week', '2026-11-16');
  const snaps = [
    snap('2026-11-16', 10, [
      row('a', {
        worst: 'warning',
        alerts: 2,
        now: 'warning',
        lastAlertAt: '2026-11-16T01:00:00.000Z',
      }),
    ]),
    snap('2026-11-18', 12, [
      row('a', {
        worst: 'alert',
        alerts: 3,
        now: 'normal',
        lastAlertAt: '2026-11-18T01:00:00.000Z',
        worstInput: 'Flow-10',
      }),
      row('b', {
        worst: 'frozen',
        alerts: 1,
        now: 'frozen',
        lastAlertAt: '2026-11-18T02:00:00.000Z',
      }),
    ]),
    // Outside the week: ignored.
    snap('2026-11-25', 99, [row('z')]),
  ];
  const s = aggregateSnapshots(snaps, week, '2026-11-20');

  it('merges a model across days: worst, total alerts, days alerted', () => {
    const a = s.rows.find((r) => r.modelId === 'a')!;
    expect(a).toMatchObject({ worst: 'alert', alerts: 5, daysAlerted: 2 });
  });

  it('takes status and figures from the model’s latest appearance', () => {
    const a = s.rows.find((r) => r.modelId === 'a')!;
    expect(a.lastStatus).toBe('normal');
    expect(a.worstInput).toBe('Flow-10');
    expect(a.lastAlertAt).toBe('2026-11-18T01:00:00.000Z');
  });

  it('a trend per day of the week, from each day’s alerts', () => {
    const a = s.rows.find((r) => r.modelId === 'a')!;
    expect(a.trend).toEqual([2, 0, 3, 0, 0, 0, 0]);
  });

  it('KPI: watched is the most watched in a day; open / recovered / critical by the latest word', () => {
    expect(s.kpi).toEqual({
      watched: 12,
      alerted: 2,
      stillOpen: 1, // b frozen
      recovered: 1, // a back to normal
      reachedCritical: 1, // a reached alert
    });
  });

  it('coverage counts days with a snapshot against the days so far', () => {
    expect(s.coverage).toEqual({ daysWithData: 2, days: 5 });
  });

  it('the chart counts distinct models alerting per day', () => {
    expect(s.chart).toEqual([1, 0, 2, 0, 0, 0, 0]);
  });

  it('a day period is that day’s rows, one day each, with no trend', () => {
    const d = aggregateSnapshots(
      snaps,
      periodRange('day', '2026-11-18'),
      '2026-11-18',
    );
    expect(d.rows.map((r) => [r.modelId, r.daysAlerted, r.trend])).toEqual([
      ['a', 1, []],
      ['b', 1, []],
    ]);
    expect(d.chart).toEqual([]);
  });

  it('no snapshots is an empty summary, not an error', () => {
    const e = aggregateSnapshots([], week, '2026-11-20');
    expect(e).toMatchObject({
      rows: [],
      chart: [0, 0, 0, 0, 0, 0, 0],
      legend: null,
    });
    expect(e.kpi.watched).toBe(0);
  });
});

describe('sumSummaries', () => {
  it('adds workspaces’ KPIs and charts bucket by bucket', () => {
    const k = (n: number) => ({
      watched: n,
      alerted: n,
      stillOpen: n,
      recovered: n,
      reachedCritical: n,
    });
    expect(
      sumSummaries(
        [
          { kpi: k(1), chart: [1, 0, 2] },
          { kpi: k(2), chart: [0, 3, 1] },
        ],
        3,
      ),
    ).toEqual({ kpi: k(3), chart: [1, 3, 3] });
  });
});

describe('filterSortPage', () => {
  const r = (id: string, over: Partial<SummaryRow>): SummaryRow => ({
    modelId: id,
    model: id,
    worst: 'warning',
    alerts: 1,
    daysAlerted: 1,
    lastStatus: 'normal',
    lastAlertAt: '',
    reason: '',
    worstInput: null,
    outOfRangePct: null,
    outOfRangeBand: null,
    sdRatio: null,
    sdBand: null,
    trend: [],
    ...over,
  });
  const rows = [
    r('Boiler', { worst: 'alert', alerts: 5, lastStatus: 'normal' }),
    r('Cracker', { worst: 'frozen', alerts: 2, lastStatus: 'frozen' }),
    r('Absorber', { worst: 'warning', alerts: 9, lastStatus: 'warning' }),
    r('Dryer', { worst: 'warning', alerts: 1, lastStatus: 'normal' }),
  ];
  const ids = (x: { rows: SummaryRow[] }) => x.rows.map((y) => y.modelId);

  it('default order: still open first, then the worst, then the noisiest', () => {
    expect(ids(filterSortPage(rows, {}))).toEqual([
      'Cracker',
      'Absorber',
      'Boiler',
      'Dryer',
    ]);
  });

  it('other orders: worst, most alerts, name', () => {
    expect(ids(filterSortPage(rows, { sort: 'worst' }))[0]).toBe('Boiler');
    expect(ids(filterSortPage(rows, { sort: 'alerts' }))[0]).toBe('Absorber');
    expect(ids(filterSortPage(rows, { sort: 'name' }))).toEqual([
      'Absorber',
      'Boiler',
      'Cracker',
      'Dryer',
    ]);
  });

  it('filters by status, by name (case-insensitive), and by chosen models', () => {
    expect(ids(filterSortPage(rows, { status: 'open' })).sort()).toEqual([
      'Absorber',
      'Cracker',
    ]);
    expect(ids(filterSortPage(rows, { status: 'recovered' })).sort()).toEqual([
      'Boiler',
      'Dryer',
    ]);
    expect(ids(filterSortPage(rows, { status: 'critical' }))).toEqual([
      'Boiler',
    ]);
    expect(ids(filterSortPage(rows, { q: 'crack' }))).toEqual(['Cracker']);
    expect(
      ids(filterSortPage(rows, { modelIds: ['Dryer', 'Boiler'] })),
    ).toEqual(['Boiler', 'Dryer']);
  });

  it('pages, reporting the total before paging', () => {
    const p2 = filterSortPage(rows, { sort: 'name', page: 2, limit: 3 });
    expect(p2).toEqual({ rows: [rows[3]], total: 4 });
  });
});
