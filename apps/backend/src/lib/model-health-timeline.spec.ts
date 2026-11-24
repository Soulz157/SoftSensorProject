import {
  buildHealthTimeline,
  type TimelineEventInput,
} from './model-health-timeline';
import { diagnose, parseEvidence, playbookFor } from './notification-playbook';

const T = { outOfRangeWarnPct: 5, outOfRangeCriticalPct: 20 };
const H = 3_600_000;
const t0 = Date.UTC(2026, 10, 3, 0, 0, 0);

let seq = 0;
function ev(
  hoursFromT0: number,
  kind: string,
  over: Partial<TimelineEventInput> = {},
): TimelineEventInput {
  seq += 1;
  return {
    id: `e${seq}`,
    kind,
    severity: 'INFO',
    fromStatus: null,
    toStatus: null,
    reason: null,
    createdAt: new Date(t0 + hoursFromT0 * H),
    headline: `${kind} headline`,
    hint: null,
    evidence: null,
    ...over,
  };
}

const warn = (h: number, reason: string, from = 'normal') =>
  ev(h, 'MONITORING_WARNING', {
    severity: 'WARNING',
    fromStatus: from,
    toStatus: 'warning',
    reason,
  });
const alert = (h: number, reason: string, from = 'warning') =>
  ev(h, 'MONITORING_ALERT', {
    severity: 'CRITICAL',
    fromStatus: from,
    toStatus: 'alert',
    reason,
  });
const recovered = (h: number, from = 'warning') =>
  ev(h, 'MONITORING_RECOVERED', { fromStatus: from, toStatus: 'normal' });

describe('playbookFor', () => {
  it.each([
    ['MONITORING_ALERT', 'STALE', 'not-running', 'none'],
    ['MONITORING_ALERT', 'SOURCE_UNREACHABLE', 'not-running', 'none'],
    ['PREFLIGHT_FAILED', null, 'not-running', 'none'],
    ['SENSOR_FROZEN', 'SENSOR_FROZEN', 'input-data', 'unreliable'],
    ['MONITORING_WARNING', 'DRIFT_WARN', 'operating-range', 'caution'],
    ['MONITORING_ALERT', 'DRIFT_CRITICAL', 'operating-range', 'unreliable'],
    ['MONITORING_WARNING', 'RESIDUAL_SD_WARN', 'lab-mismatch', 'caution'],
    ['MONITORING_ALERT', 'RESIDUAL_SD_CRITICAL', 'lab-mismatch', 'unreliable'],
    ['MODEL_STARTED', null, 'activity', 'ok'],
  ])('%s / %s → %s, value %s', (kind, reason, category, trust) => {
    const p = playbookFor({ kind, reason });
    expect(p.category).toBe(category);
    expect(p.trust).toBe(trust);
  });

  it('never tells the reader to retrain on frozen data', () => {
    const p = playbookFor({ kind: 'SENSOR_FROZEN', reason: 'SENSOR_FROZEN' });
    expect(p.action).toMatch(/Do not retrain/);
  });

  it('a recovery needs no action', () => {
    expect(
      playbookFor({ kind: 'MONITORING_RECOVERED', toStatus: 'normal' }).action,
    ).toBeNull();
  });
});

describe('diagnose', () => {
  const base = {
    worstColumn: 'Flow-10',
    maxOutOfRangePct: 0,
    sdRatio: 1,
    warnSd: 2,
    criticalSd: 3,
    frozenColumns: [] as string[],
  };

  it('residual high, inputs in range → the model drifted', () => {
    expect(diagnose({ ...base, sdRatio: 2.4 }, T)?.diagnosis).toBe(
      'model-degraded',
    );
  });

  it('residual high and inputs out of range → new operating regime', () => {
    const d = diagnose({ ...base, sdRatio: 3.2, maxOutOfRangePct: 30 }, T);
    expect(d?.diagnosis).toBe('new-operating-regime');
    expect(d?.summary).toContain('Flow-10');
  });

  it('out of range but the lab agrees → extrapolating, watch it', () => {
    expect(diagnose({ ...base, maxOutOfRangePct: 12 }, T)?.diagnosis).toBe(
      'extrapolating',
    );
  });

  it('a frozen tag outranks every other number', () => {
    expect(
      diagnose({ ...base, sdRatio: 5, frozenColumns: ['Level-1'] }, T)
        ?.diagnosis,
    ).toBe('bad-input-data');
  });

  it('nothing to read → null', () => {
    expect(diagnose(null, T)).toBeNull();
    expect(
      diagnose({ ...base, maxOutOfRangePct: null, sdRatio: null }, T),
    ).toBeNull();
  });

  it('parseEvidence narrows an untyped payload', () => {
    expect(parseEvidence({ sdRatio: 2, frozenColumns: ['a', 1] })).toEqual({
      worstColumn: null,
      maxOutOfRangePct: null,
      sdRatio: 2,
      warnSd: null,
      criticalSd: null,
      sdStatus: null,
      frozenColumns: ['a'],
    });
    expect(parseEvidence('x')).toBeNull();
  });
});

describe('buildHealthTimeline', () => {
  it('one episode from leaving normal until back to normal', () => {
    const rows = buildHealthTimeline(
      [
        warn(0, 'RESIDUAL_SD_WARN'),
        alert(2, 'RESIDUAL_SD_CRITICAL'),
        warn(5, 'RESIDUAL_SD_WARN', 'alert'),
        recovered(9),
      ],
      T,
    );
    expect(rows).toHaveLength(1);
    const [e] = rows;
    expect(e.type).toBe('episode');
    expect(e.open).toBe(false);
    expect(e.severity).toBe('CRITICAL');
    expect(e.statusPath).toEqual([
      'normal',
      'warning',
      'alert',
      'warning',
      'normal',
    ]);
    expect(e.category).toBe('lab-mismatch');
    expect(e.lastAt).toBe(new Date(t0 + 9 * H).toISOString());
  });

  it('an open episode reads as its latest problem', () => {
    const [e] = buildHealthTimeline(
      [warn(0, 'DRIFT_WARN'), alert(3, 'RESIDUAL_SD_CRITICAL')],
      T,
    );
    expect(e.open).toBe(true);
    expect(e.kind).toBe('MONITORING_ALERT');
    expect(e.category).toBe('lab-mismatch');
    expect(e.reasons).toEqual(['DRIFT_WARN', 'RESIDUAL_SD_CRITICAL']);
  });

  it('folds chattering episodes of the same reason', () => {
    const rows = buildHealthTimeline(
      [
        alert(0, 'STALE', 'normal'),
        recovered(1, 'alert'),
        alert(2, 'STALE', 'normal'),
        recovered(3, 'alert'),
        alert(4, 'STALE', 'normal'),
      ],
      T,
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].occurrences).toBe(3);
    expect(rows[0].open).toBe(true);
    expect(rows[0].category).toBe('not-running');
  });

  it('does not fold episodes far apart', () => {
    const rows = buildHealthTimeline(
      [
        alert(0, 'STALE', 'normal'),
        recovered(1, 'alert'),
        alert(30, 'STALE', 'normal'),
      ],
      T,
    );
    expect(rows).toHaveLength(2);
  });

  it('folds repeated failed retrains', () => {
    const rows = buildHealthTimeline(
      [
        ev(0, 'RETRAIN_FAILED', { severity: 'WARNING' }),
        ev(0.5, 'RETRAIN_FAILED', { severity: 'WARNING' }),
      ],
      T,
    );
    expect(rows.map((r) => [r.kind, r.occurrences])).toEqual([
      ['RETRAIN_FAILED', 2],
    ]);
  });

  it('folds repeated failed deploy checks but keeps activity rows apart', () => {
    const rows = buildHealthTimeline(
      [
        ev(0, 'PREFLIGHT_FAILED', { severity: 'CRITICAL' }),
        ev(1, 'PREFLIGHT_FAILED', { severity: 'CRITICAL' }),
        ev(2, 'PREFLIGHT_FAILED', { severity: 'CRITICAL' }),
        ev(3, 'MODEL_STARTED'),
        ev(4, 'MODEL_STARTED'),
      ],
      T,
    );
    expect(rows.map((r) => [r.kind, r.occurrences])).toEqual([
      ['MODEL_STARTED', 1],
      ['MODEL_STARTED', 1],
      ['PREFLIGHT_FAILED', 3],
    ]);
  });

  it('keeps the peak evidence and diagnoses the episode from it', () => {
    const ev1 = {
      worstColumn: 'Analyzer-4',
      maxOutOfRangePct: 2,
      sdRatio: 2.2,
      warnSd: 2,
      criticalSd: 3,
      frozenColumns: [],
    };
    const [e] = buildHealthTimeline(
      [
        { ...warn(0, 'RESIDUAL_SD_WARN'), evidence: ev1 },
        {
          ...alert(1, 'RESIDUAL_SD_CRITICAL'),
          evidence: { ...ev1, sdRatio: 3.4 },
        },
      ],
      T,
    );
    expect(e.evidence?.sdRatio).toBe(3.4);
    expect(e.diagnosis?.diagnosis).toBe('model-degraded');
  });

  it('older events without evidence get no diagnosis', () => {
    const [e] = buildHealthTimeline([warn(0, 'RESIDUAL_SD_WARN')], T);
    expect(e.evidence).toBeNull();
    expect(e.diagnosis).toBeNull();
  });

  it('newest row first', () => {
    const rows = buildHealthTimeline(
      [ev(5, 'VERSION_PROMOTED'), warn(0, 'DRIFT_WARN'), recovered(2)],
      T,
    );
    expect(rows.map((r) => r.kind)).toEqual([
      'VERSION_PROMOTED',
      'MONITORING_WARNING',
    ]);
  });
});
