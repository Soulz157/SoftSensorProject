import {
  ALERT_SHARE,
  classifyResidualPoints,
  RESIDUAL_POINT_HOURS,
  RESIDUAL_POINT_STALE_HOURS,
  WARN_SHARE,
  type ResidualPointWindow,
  type ResidualSdThresholds,
} from '@/lib/residual-sd-health';

const HOUR = 60 * 60 * 1000;
const NOW = new Date('2026-11-03T12:00:00.000Z');
const THRESHOLDS: ResidualSdThresholds = { warnSd: 2, criticalSd: 3 };
const SD = 10;

/** A joined window `hoursAgo` before NOW holding these |residuals|. */
function window(hoursAgo: number, ...abs: number[]): ResidualPointWindow {
  return {
    windowStart: new Date(NOW.getTime() - hoursAgo * HOUR),
    n: abs.length,
    absResiduals: abs,
  };
}

/** One window of one pair per value, hourly, the newest 30 h ago. */
function hourly(values: number[]): ResidualPointWindow[] {
  return values.map((v, i) => window(30 + i, v));
}

/** 24 hourly points: `over3` beyond 3 SD, `over2` more between 2 and 3 SD. */
function day(over2: number, over3: number): ResidualPointWindow[] {
  const vals = [
    ...Array<number>(over3).fill(35),
    ...Array<number>(over2).fill(25),
  ];
  while (vals.length < 24) vals.push(5);
  return hourly(vals);
}

const classify = (
  windows: ResidualPointWindow[],
  baselineSd: number | null = SD,
  thresholds = THRESHOLDS,
) => classifyResidualPoints({ windows, baselineSd, thresholds, now: NOW });

describe('classifyResidualPoints: share of points beyond each band', () => {
  it('uses 15% beyond the warn band and 5% beyond the critical band', () => {
    expect(WARN_SHARE).toBe(0.15);
    expect(ALERT_SHARE).toBe(0.05);
  });

  it('is OK when only a few points of a day stray past 2 SD', () => {
    // 3 of 24 = 12.5%: what a healthy model does on about 1 day in 10.
    const v = classify(day(3, 0));
    expect(v).toMatchObject({
      status: 'OK',
      n: 24,
      overWarn: 3,
      overCritical: 0,
    });
  });

  it('warns once more than 15% of the points are beyond 2 SD', () => {
    const v = classify(day(4, 0)); // 4 of 24 = 16.7%
    expect(v.status).toBe('WARN');
    expect(v.shareOverWarn).toBeCloseTo(4 / 24);
  });

  it('one point beyond 3 SD in a busy day is not an alert on its own', () => {
    // The old rule alerted on this; a healthy model does it ~6% of days.
    const v = classify(day(0, 1)); // 1 of 24 = 4.2%
    expect(v.status).toBe('OK');
    expect(v.overCritical).toBe(1);
    expect(v.ratio).toBe(3.5); // the worst point is still reported
  });

  it('alerts once more than 5% of the points are beyond 3 SD', () => {
    const v = classify(day(0, 2)); // 2 of 24 = 8.3%
    expect(v.status).toBe('ALERT');
    expect(v.shareOverCritical).toBeCloseTo(2 / 24);
  });

  it('counts a point beyond 3 SD as beyond 2 SD too', () => {
    const v = classify(day(2, 2));
    expect(v.overWarn).toBe(4);
    expect(v.overCritical).toBe(2);
  });

  it('with a sparse lab, the one point it has still decides', () => {
    expect(classify([window(30, 35)]).status).toBe('ALERT'); // 1 of 1
    expect(classify([window(30, 25)]).status).toBe('WARN');
    expect(classify([window(30, 15)]).status).toBe('OK');
  });

  it('treats a point exactly ON a guard line as inside it', () => {
    expect(classify([window(30, 20)]).status).toBe('OK');
    expect(classify([window(30, 30)]).status).toBe('WARN');
  });

  it('pools every pair of a multi-pair window', () => {
    const v = classify([window(30, 35, 5, 5, 5, 5, 5, 5, 5, 5, 5)]);
    expect(v).toMatchObject({ n: 10, overCritical: 1, status: 'ALERT' }); // 10%
  });

  it('judges the latest 24 h counted back from the newest JOINED window', () => {
    const v = classify([
      window(30, 5),
      window(30 + RESIDUAL_POINT_HOURS - 1, 5),
      window(30 + RESIDUAL_POINT_HOURS + 1, 99),
    ]);
    expect(v).toMatchObject({ status: 'OK', n: 2, worstAbsResidual: 5 });
  });

  describe('windows whose residuals were never recorded', () => {
    it('are no evidence, never a perfect score', () => {
      // Joined before every residual was kept: n says 1, the list is empty.
      const unrecorded: ResidualPointWindow = {
        windowStart: new Date(NOW.getTime() - 30 * HOUR),
        n: 1,
        absResiduals: [],
      };
      expect(classify([unrecorded]).status).toBe('UNKNOWN');
    });

    it('are left out while recorded ones are graded', () => {
      const partial: ResidualPointWindow = {
        windowStart: new Date(NOW.getTime() - 31 * HOUR),
        n: 3,
        absResiduals: [1],
      };
      const v = classify([window(30, 35), partial]);
      expect(v).toMatchObject({ status: 'ALERT', n: 1 });
    });
  });

  it('is UNKNOWN, never OK, with no reference SD or a zero one', () => {
    expect(classify([window(30, 5)], null).status).toBe('UNKNOWN');
    expect(classify([window(30, 5)], 0).status).toBe('UNKNOWN');
  });

  it('is UNKNOWN when no ground truth has joined', () => {
    expect(classify([]).status).toBe('UNKNOWN');
    expect(classify([window(30)]).status).toBe('UNKNOWN');
  });

  it('is UNKNOWN once the newest evidence is stale', () => {
    expect(classify([window(RESIDUAL_POINT_STALE_HOURS + 1, 99)]).status).toBe(
      'UNKNOWN',
    );
  });

  it('follows the schedule thresholds, not a hard-coded 2 and 3', () => {
    const tight = { warnSd: 1, criticalSd: 1.5 };
    expect(classify([window(30, 12)], SD, tight).status).toBe('WARN');
    expect(classify([window(30, 16)], SD, tight).status).toBe('ALERT');
  });

  describe('held-deviation fallback (one value, so it decides alone)', () => {
    const held = { worstAbsResidual: 35 };

    it('grades the held deviation while no pair has joined', () => {
      const v = classifyResidualPoints({
        windows: [],
        baselineSd: SD,
        thresholds: THRESHOLDS,
        heldFallback: held,
        now: NOW,
      });
      expect(v).toMatchObject({
        status: 'ALERT',
        ratio: 3.5,
        basis: 'held',
        n: 0,
      });
    });

    it('is ignored the moment a joined pair exists', () => {
      const v = classifyResidualPoints({
        windows: [window(30, 5)],
        baselineSd: SD,
        thresholds: THRESHOLDS,
        heldFallback: held,
        now: NOW,
      });
      expect(v).toMatchObject({ status: 'OK', basis: 'pairs' });
    });

    it('stays UNKNOWN without a reference SD, and OK inside the band', () => {
      const base = {
        windows: [],
        thresholds: THRESHOLDS,
        heldFallback: held,
        now: NOW,
      };
      expect(classifyResidualPoints({ ...base, baselineSd: null }).status).toBe(
        'UNKNOWN',
      );
      expect(classifyResidualPoints({ ...base, baselineSd: 100 }).status).toBe(
        'OK',
      );
    });
  });
});
