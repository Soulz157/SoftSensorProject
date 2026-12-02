import {
  buildDigestData,
  resolveStatusSince,
  buildDigestRows,
  outOfRangeBandFor,
  parseMetrics,
  sdBandFor,
  shortReason,
  summarizeDrift,
  type DigestStateInput,
  type DigestThresholds,
  buildMetrics,
} from './notification-digest';
import type { RangeDriftReport } from './input-range-drift';

const LEGEND: DigestThresholds = {
  outOfRangeWarnPct: 5,
  outOfRangeCriticalPct: 20,
};

describe('band grading (MODEL-SERVE-031)', () => {
  it('grades out-of-range % with >= at its own cutoffs', () => {
    expect(outOfRangeBandFor(4.9, LEGEND)).toBe('ok');
    expect(outOfRangeBandFor(5, LEGEND)).toBe('warn');
    expect(outOfRangeBandFor(20, LEGEND)).toBe('crit');
    expect(outOfRangeBandFor(null, LEGEND)).toBeNull();
  });

  it('grades the SD ratio against the per-model warn/crit bands', () => {
    expect(sdBandFor(1.9, 2, 3)).toBe('ok');
    // Strictly beyond: a point exactly on the guard line is on the band.
    expect(sdBandFor(2, 2, 3)).toBe('ok');
    expect(sdBandFor(2.1, 2, 3)).toBe('warn');
    expect(sdBandFor(3, 2, 3)).toBe('warn');
    expect(sdBandFor(3.1, 2, 3)).toBe('crit');
    expect(sdBandFor(null, 2, 3)).toBeNull();
    expect(sdBandFor(2, null, null)).toBeNull();
  });
});

describe('summarizeDrift', () => {
  it('names the input with the largest out-of-range share (MODEL-SERVE-036)', () => {
    const report = {
      status: 'WARN',
      columns: [
        { column: 'A', status: 'WARN', outOfRangePct: 9 },
        { column: 'B', status: 'OK', outOfRangePct: 1 },
        // Ungraded columns never name the worst input.
        { column: 'C', status: 'INSUFFICIENT_DATA', outOfRangePct: 80 },
      ],
    } as unknown as RangeDriftReport;
    expect(summarizeDrift(report)).toEqual({
      worstColumn: 'A',
      maxOutOfRangePct: 9,
    });
  });

  it('keeps nulls when no column has a computed value', () => {
    const report = {
      status: 'UNKNOWN',
      columns: [{ column: 'A', status: 'UNKNOWN', outOfRangePct: null }],
    } as unknown as RangeDriftReport;
    expect(summarizeDrift(report)).toEqual({
      worstColumn: null,
      maxOutOfRangePct: null,
    });
  });
});

describe('parseMetrics', () => {
  it('returns null for a non-object and nulls for wrong-typed fields', () => {
    expect(parseMetrics(null)).toBeNull();
    expect(parseMetrics([1])).toBeNull();
    expect(parseMetrics({ maxOutOfRangePct: 'x', sdRatio: 2 })).toMatchObject({
      maxOutOfRangePct: null,
      sdRatio: 2,
    });
  });

  it('reads a row persisted before MODEL-SERVE-036 (worstPsiColumn)', () => {
    expect(
      parseMetrics({ worstPsiColumn: 'FI-1', worstPsi: 0.3 }),
    ).toMatchObject({ worstColumn: 'FI-1' });
    expect(
      parseMetrics({ worstColumn: 'TI-2', worstPsiColumn: 'FI-1' }),
    ).toMatchObject({ worstColumn: 'TI-2' });
  });
});

function state(over: Partial<DigestStateInput>): DigestStateInput {
  return {
    modelId: 'm',
    modelName: 'M',
    status: 'OK',
    reason: null,
    frozenColumns: [],
    metrics: null,
    ...over,
  };
}

describe('buildDigestRows', () => {
  it('keeps only problem states, worst first then by name', () => {
    const rows = buildDigestRows(
      [
        state({ modelId: '1', modelName: 'Ok', status: 'OK' }),
        state({ modelId: '2', modelName: 'Warn', status: 'WARN' }),
        state({ modelId: '3', modelName: 'Alert', status: 'ALERT' }),
        state({ modelId: '4', modelName: 'Off', status: 'OFF' }),
      ],
      LEGEND,
    );
    expect(rows.map((r) => r.model)).toEqual(['Alert', 'Warn']);
  });

  it('shows frozen rows with no OoR and the frozen columns', () => {
    const [row] = buildDigestRows(
      [
        state({
          status: 'FROZEN',
          frozenColumns: ['FI-1', 'TI-2'],
          metrics: { worstColumn: 'FI-1', maxOutOfRangePct: 50 },
        }),
      ],
      LEGEND,
    );
    expect(row.worstInput).toBeNull();
    expect(row.outOfRangePct).toBeNull();
    expect(row.reason).toBe('Frozen: FI-1, TI-2');
  });

  it('grades each metric on its own and leaves a missing SD ratio null', () => {
    const [row] = buildDigestRows(
      [
        state({
          status: 'ALERT',
          reason: 'DRIFT_CRITICAL',
          metrics: {
            worstColumn: 'FI-1001',
            maxOutOfRangePct: 24,
            sdRatio: null,
            warnSd: 1.5,
            criticalSd: 3,
          },
        }),
      ],
      LEGEND,
    );
    expect(row).toMatchObject({
      reason: 'Drift',
      worstInput: 'FI-1001',
      outOfRangeBand: 'crit',
      sdRatio: null,
      sdBand: null,
    });
  });
});

describe('deploy-aware status word', () => {
  it('lists a stopped model as OFFLINE, matching the bell, not as ALERT', () => {
    const [row] = buildDigestRows(
      [
        state({
          status: 'ALERT',
          reason: 'SOURCE_UNREACHABLE',
          metrics: { statusWord: 'offline' },
        }),
      ],
      LEGEND,
    );
    expect(row.status).toBe('offline');
  });

  it('drops a model whose persisted word is normal even if raw health looks bad', () => {
    expect(
      buildDigestRows(
        [state({ status: 'WARN', metrics: { statusWord: 'normal' } })],
        LEGEND,
      ),
    ).toEqual([]);
  });

  it('falls back to raw health for a row written before the word was stored', () => {
    const [row] = buildDigestRows([state({ status: 'WARN' })], LEGEND);
    expect(row.status).toBe('warning');
  });
});

describe('buildDigestData', () => {
  it('counts each status and keeps the watched total', () => {
    const d = buildDigestData({
      workspaceName: 'ROC',
      total: 12,
      legend: LEGEND,
      changes: [],
      at: new Date('2026-10-07T09:00:00.000Z'),
      states: [
        state({ modelId: '1', status: 'ALERT' }),
        state({ modelId: '2', status: 'CRITICAL' }),
        state({ modelId: '3', status: 'WARN' }),
      ],
    });
    expect(d).toMatchObject({
      total: 12,
      alertCount: 2,
      warningCount: 1,
      frozenCount: 0,
    });
  });
});

describe('shortReason', () => {
  it('uses short labels that do not contradict the band column', () => {
    expect(shortReason('RESIDUAL_SD_WARN')).toBe('Residual SD');
    expect(shortReason('DRIFT_WARN')).toBe('Drift');
    expect(shortReason(null)).toBe('—');
  });
});

describe('status since / longest (MODEL-SERVE-031)', () => {
  const now = new Date('2026-10-07T09:00:00.000Z');
  const base = {
    prevStatus: 'ALERT',
    prevUpdatedAt: new Date('2026-10-01T00:00:00.000Z'),
    nextStatus: 'ALERT',
    nextWord: 'alert',
    now,
  };
  const prev = (statusWord: string, statusSince: string | null) => ({
    worstColumn: null,
    maxOutOfRangePct: null,
    sdRatio: null,
    warnSd: null,
    criticalSd: null,
    statusWord,
    statusSince,
  });

  it('carries the since-time forward while the status word is unchanged', () => {
    expect(
      resolveStatusSince({
        ...base,
        prevMetrics: prev('alert', '2026-10-05T06:00:00.000Z'),
      }),
    ).toBe('2026-10-05T06:00:00.000Z');
  });

  it('resets to now when the status word changes', () => {
    expect(
      resolveStatusSince({
        ...base,
        prevMetrics: prev('warning', '2026-10-05T06:00:00.000Z'),
      }),
    ).toBe(now.toISOString());
  });

  it('uses updatedAt of a row written before metrics existed, when the status is unchanged', () => {
    expect(resolveStatusSince({ ...base, prevMetrics: null })).toBe(
      '2026-10-01T00:00:00.000Z',
    );
    expect(
      resolveStatusSince({ ...base, prevMetrics: null, prevStatus: 'WARN' }),
    ).toBe(now.toISOString());
  });

  it('starts at now for a brand-new row', () => {
    expect(
      resolveStatusSince({
        ...base,
        prevMetrics: null,
        prevStatus: null,
        prevUpdatedAt: null,
      }),
    ).toBe(now.toISOString());
  });

  it('computes open minutes per row and picks the longest problem', () => {
    const d = buildDigestData({
      workspaceName: 'ROC',
      total: 3,
      legend: LEGEND,
      changes: [],
      at: now,
      states: [
        state({
          modelId: '1',
          modelName: 'Recent',
          status: 'ALERT',
          metrics: {
            statusWord: 'alert',
            statusSince: '2026-10-07T08:00:00.000Z',
          },
        }),
        state({
          modelId: '2',
          modelName: 'Old',
          status: 'WARN',
          metrics: {
            statusWord: 'warning',
            statusSince: '2026-10-05T09:00:00.000Z',
          },
        }),
        state({ modelId: '3', modelName: 'Unknown', status: 'WARN' }),
      ],
    });
    expect(d.rows.find((r) => r.model === 'Recent')?.openMinutes).toBe(60);
    expect(d.rows.find((r) => r.model === 'Unknown')?.openMinutes).toBeNull();
    expect(d.longest).toEqual({
      model: 'Old',
      status: 'warning',
      since: '2026-10-05T09:00:00.000Z',
      minutes: 2880,
    });
  });

  it('has no longest when no row has a since-time', () => {
    const d = buildDigestData({
      workspaceName: 'ROC',
      total: 1,
      legend: LEGEND,
      changes: [],
      at: now,
      states: [state({ status: 'WARN' })],
    });
    expect(d.longest).toBeNull();
  });
});

describe('residual band follows the stored verdict (share of points)', () => {
  it('uses the verdict when there is one, whatever the worst point says', () => {
    // Worst point 3.5 SD, but only 1 of 24 beyond 3 SD: the verdict is OK.
    expect(sdBandFor(3.5, 2, 3, 'OK')).toBe('ok');
    // Worst point 2.4 SD, yet more than 5% beyond 3 SD is impossible here,
    // so a WARN verdict stays warn rather than being re-graded.
    expect(sdBandFor(2.4, 2, 3, 'WARN')).toBe('warn');
    expect(sdBandFor(3.9, 2, 3, 'ALERT')).toBe('crit');
    expect(sdBandFor(3.9, 2, 3, 'UNKNOWN')).toBeNull();
  });

  it('falls back to the worst point only for rows stored before the verdict', () => {
    expect(sdBandFor(3.1, 2, 3, null)).toBe('crit');
    expect(sdBandFor(3.1, 2, 3)).toBe('crit');
  });

  it('stores the verdict and its counts, and reads them back', () => {
    const m = buildMetrics({
      driftSummary: null,
      sdRatio: 3.84,
      thresholds: { warnSd: 2, criticalSd: 3 },
      residual: { status: 'ALERT', n: 25, overWarn: 5, overCritical: 3 },
      statusWord: 'alert',
      statusSince: null,
    });
    expect(parseMetrics(JSON.parse(JSON.stringify(m)))).toMatchObject({
      sdStatus: 'ALERT',
      sdPoints: 25,
      sdOverWarn: 5,
      sdOverCritical: 3,
    });
    expect(parseMetrics({ sdRatio: 1, sdStatus: 'NOPE' })?.sdStatus).toBeNull();
  });
});
