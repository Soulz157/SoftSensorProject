import { buildDailySummaryData } from './notification-daily-summary';
import {
  buildDailySummaryMessage,
  renderEmail,
  renderTeamsCard,
} from './notification-message';

const legend = { outOfRangeWarnPct: 5, outOfRangeCriticalPct: 20 };
const windowEnd = new Date('2026-11-11T01:00:00Z'); // 08:00 Bangkok
const windowStart = new Date('2026-11-10T01:00:00Z');

const models = [
  { modelId: 'm1', modelName: 'TS-101' },
  { modelId: 'm2', modelName: 'FCC-2' },
  { modelId: 'm3', modelName: 'LAB-Q1' },
];

const ev = (
  modelId: string,
  kind: string,
  iso: string,
  reason: string | null = null,
) => ({
  modelId,
  kind,
  reason,
  createdAt: new Date(iso),
});

const metrics = (statusWord: string) => ({
  statusWord,
  worstColumn: 'FI-1',
  maxOutOfRangePct: 24,
  sdRatio: 2.1,
  warnSd: 1.5,
  criticalSd: 3,
});

function build() {
  return buildDailySummaryData({
    workspaceName: 'Plant A',
    models,
    events: [
      ev('m1', 'MONITORING_WARNING', '2026-11-10T03:00:00Z', 'DRIFT_WARN'),
      ev('m1', 'MONITORING_ALERT', '2026-11-10T05:00:00Z', 'DRIFT_CRITICAL'),
      ev(
        'm2',
        'MONITORING_WARNING',
        '2026-11-10T06:00:00Z',
        'RESIDUAL_SD_WARN',
      ),
      // Not a health problem: ignored.
      ev('m3', 'MODEL_STARTED', '2026-11-10T07:00:00Z'),
      // Not a watched model: ignored.
      ev('mX', 'MONITORING_ALERT', '2026-11-10T07:00:00Z'),
    ],
    states: [
      { modelId: 'm1', status: 'ALERT', metrics: metrics('alert') },
      { modelId: 'm2', status: 'OK', metrics: metrics('normal') },
    ],
    legend,
    windowStart,
    windowEnd,
  });
}

describe('buildDailySummaryData', () => {
  it('counts the KPIs over the watched models only', () => {
    expect(build().kpi).toEqual({
      watched: 3,
      alerted: 2,
      stillOpen: 1,
      recovered: 1,
      reachedCritical: 1,
    });
  });

  it('one row per alerted model: worst status, alert count, where it is now', () => {
    const rows = build().rows;
    expect(
      rows.map((r) => [r.model, r.worst, r.alerts, r.now, r.reason]),
    ).toEqual([
      // Still open first.
      ['TS-101', 'alert', 2, 'alert', 'Drift'],
      ['FCC-2', 'warning', 1, 'normal', 'Residual SD'],
    ]);
    expect(rows[0].outOfRangeBand).toBe('crit');
    expect(rows[0].sdBand).toBe('warn');
  });

  it('a quiet day has no rows and says all clear', () => {
    const d = buildDailySummaryData({
      workspaceName: 'Plant A',
      models,
      events: [],
      states: [],
      legend,
      windowStart,
      windowEnd,
    });
    expect(d.rows).toEqual([]);
    const msg = buildDailySummaryMessage({ daily: d, workspaceId: 'ws1' });
    expect(msg.title).toBe(
      'SoftSensor daily summary — Plant A: all 3 models normal in the last 24h',
    );
  });
});

describe('daily summary rendering', () => {
  const msg = buildDailySummaryMessage({ daily: build(), workspaceId: 'ws1' });

  it('titles the message with how many models alerted', () => {
    expect(msg.title).toBe(
      'SoftSensor daily summary — Plant A: 2 of 3 models alerted in the last 24h',
    );
    expect(msg.bodyText).toContain(
      'Watched 3 · Alerted 2 · Still alerting 1 · Recovered 1 · Reached critical 1',
    );
  });

  it('Teams: KPI facts, a table row per model and an Open button each', () => {
    const card = JSON.stringify(renderTeamsCard(msg));
    expect(card).toContain('"type":"FactSet"');
    // Full chat width in Teams, so table cells do not wrap.
    expect(card).toContain('"msteams":{"width":"Full"}');
    // Header row: shaded band, accent bold text.
    expect(card).toContain('"type":"ColumnSet","style":"emphasis"');
    expect(card).toContain(
      '"text":"Alerts","wrap":true,"size":"Small","weight":"Bolder","color":"Accent"',
    );
    expect(card).toContain('"title":"🔴 Still alerting","value":"1"');
    expect(card).toContain('"text":"🟢 NORMAL"');
    expect(card).toContain('"title":"Open TS-101"');
    expect(card).toContain('/models/m1');
    expect(card).toContain('"title":"Open FCC-2"');
    expect(card).toContain('/workspaces/ws1');
    // One ActionSet per model, so no button falls into Teams' overflow.
    expect(card.match(/"type":"ActionSet"/g)).toHaveLength(2);
    expect(card).not.toContain('"text":"Worst input"');
  });

  it('e-mail: an HTML table with a button per model', () => {
    const { html } = renderEmail(msg);
    expect(html).toContain('<table');
    expect(html).toContain('Open TS-101');
    expect(html).toContain('NORMAL');
  });
});
