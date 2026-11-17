import { env } from '@/config/env.config';
import {
  buildDataSourceMessage,
  buildDigestMessage,
  buildNotificationMessage,
  monitoringTransitionDetail,
  parseNotificationBody,
  renderEmail,
  renderTeamsCard,
} from './notification-message';

const PRESIGNED =
  'https://minio.local/bucket/key?X-Amz-Signature=abcd1234&X-Amz-Credential=secret';

describe('buildNotificationMessage timestamp formatting', () => {
  it('renders "Date Mon Year HH:mm UTC", not the raw ISO string', () => {
    const msg = buildNotificationMessage({
      modelId: 'model-1',
      modelName: 'Reactor Temp',
      workspaceName: 'Plant A',
      axis: 'MONITORING',
      title: 'test',
      detail: 'normal -> alert',
      severity: 'CRITICAL',
      at: new Date('2026-09-29T06:23:21.724Z'),
    });
    expect(msg.bodyText).toContain('Timestamp: 29 Sep 2026 06:23 UTC');
    expect(msg.bodyText).not.toContain('2026-09-29T06:23:21');
  });

  it('labels every line and keeps the model link last', () => {
    const msg = buildNotificationMessage({
      modelId: 'model-1',
      modelName: 'TS',
      workspaceName: 'ROC',
      axis: 'DEPLOY',
      title: 'TS: preflight failed',
      detail: 'running -> error (preflight failed)',
      rawDetailSuffix: 'Tag TI-101 not found',
      severity: 'CRITICAL',
      at: new Date('2026-01-20T17:20:00.000Z'),
    });
    expect(msg.bodyText.split('\n')).toEqual([
      'Workspace: ROC',
      'Model: TS',
      'Detail: running -> error (preflight failed)',
      'Reason: Tag TI-101 not found',
      'Timestamp: 20 Jan 2026 17:20 UTC',
      msg.modelUrl,
    ]);
  });

  it('zero-pads a single-digit hour/minute', () => {
    const msg = buildNotificationMessage({
      modelId: 'model-1',
      modelName: 'M',
      workspaceName: 'W',
      axis: null,
      title: 't',
      detail: 'd',
      severity: 'INFO',
      at: new Date('2026-01-05T03:04:09.000Z'),
    });
    expect(msg.bodyText).toContain('5 Jan 2026 03:04 UTC');
  });
});

describe('buildNotificationMessage redaction (MODEL-SERVE-022 V02)', () => {
  it('redacts a presigned URL carried in rawDetailSuffix', () => {
    const msg = buildNotificationMessage({
      modelId: 'model-1',
      modelName: 'Reactor Temp',
      workspaceName: 'Plant A',
      axis: 'DEPLOY',
      title: 'test',
      detail: 'running -> error (preflight failed)',
      rawDetailSuffix: `Materialize failed: could not read the source at ${PRESIGNED}`,
      severity: 'CRITICAL',
      at: new Date('2026-09-29T03:00:00.000Z'),
    });
    expect(msg.bodyText).not.toContain('X-Amz-Signature');
    expect(msg.bodyText).not.toContain(PRESIGNED);
    expect(msg.bodyText).toContain('[redacted url]');
  });

  it('the stored payload built from the message is ALSO redacted — the delivery row is itself a sink', () => {
    const msg = buildNotificationMessage({
      modelId: 'model-1',
      modelName: 'Reactor Temp',
      workspaceName: 'Plant A',
      axis: 'DEPLOY',
      title: 'test',
      detail: 'running -> error',
      rawDetailSuffix: PRESIGNED,
      severity: 'CRITICAL',
      at: new Date(),
    });
    // Simulate exactly what NotificationOutboxService persists.
    const storedPayload = JSON.parse(
      JSON.stringify({
        title: msg.title,
        bodyText: msg.bodyText,
        modelUrl: msg.modelUrl,
      }),
    ) as { bodyText: string };
    expect(storedPayload.bodyText).not.toContain('X-Amz-Signature');
  });

  it('redacts a presigned URL in both the Teams card and the e-mail body', () => {
    const msg = buildNotificationMessage({
      modelId: 'model-1',
      modelName: 'Reactor Temp',
      workspaceName: 'Plant A',
      axis: 'DEPLOY',
      title: 'test',
      detail: 'running -> error',
      rawDetailSuffix: PRESIGNED,
      severity: 'CRITICAL',
      at: new Date(),
    });
    const card = JSON.stringify(renderTeamsCard(msg));
    expect(card).not.toContain('X-Amz-Signature');

    const email = renderEmail(msg);
    expect(email.html).not.toContain('X-Amz-Signature');
    expect(email.text).not.toContain('X-Amz-Signature');
  });

  it('builds a working modelUrl from CLIENT_APP_URL, and falls back to the app root when modelId is null (test-send)', () => {
    const withModel = buildNotificationMessage({
      modelId: 'model-1',
      modelName: 'M',
      workspaceName: 'W',
      axis: null,
      title: 't',
      detail: 'd',
      severity: 'INFO',
      at: new Date(),
    });
    expect(withModel.modelUrl).toContain('/models/model-1');

    const withoutModel = buildNotificationMessage({
      modelId: null,
      modelName: 'Test notification',
      workspaceName: '',
      axis: null,
      title: 't',
      detail: 'd',
      severity: 'INFO',
      at: new Date(),
    });
    expect(withoutModel.modelUrl).not.toContain('/models/');
  });

  it('renders frozen columns with their flat duration', () => {
    const msg = buildNotificationMessage({
      modelId: 'model-1',
      modelName: 'M',
      workspaceName: 'W',
      axis: 'MONITORING',
      title: 't',
      detail: 'normal -> frozen',
      severity: 'WARNING',
      frozenColumns: [{ column: 'TI101', flatMinutes: 90 }],
      at: new Date(),
    });
    expect(msg.bodyText).toContain('TI101 (flat 90min)');
  });
});

describe('monitoringTransitionDetail — five-word vocabulary (D02/D09)', () => {
  it('uses the same wording the Model Detail badge uses, with the reason parenthesised', () => {
    expect(
      monitoringTransitionDetail(
        'WARN',
        'ALERT',
        'SOURCE_UNREACHABLE',
        'running',
      ),
    ).toBe('warning -> alert (Source unreachable)');
  });

  it('reads offline when deploy is stopped or error, regardless of health', () => {
    expect(monitoringTransitionDetail(null, 'OK', null, 'stopped')).toBe(
      'offline',
    );
    expect(monitoringTransitionDetail(null, 'ALERT', 'STALE', 'error')).toBe(
      'offline (No recent windows)',
    );
  });

  it('omits the "from" side on a first-ever notified transition', () => {
    expect(
      monitoringTransitionDetail(null, 'WARN', 'DRIFT_WARN', 'running'),
    ).toBe('warning (Input outside training range)');
  });
});

describe('workspace digest (MODEL-SERVE-031)', () => {
  const digest = {
    workspaceName: 'ROC Plant',
    total: 12,
    alertCount: 1,
    warningCount: 1,
    frozenCount: 0,
    offlineCount: 0,
    legend: {
      outOfRangeWarnPct: 5,
      outOfRangeCriticalPct: 20,
    },
    changes: [{ model: 'TS-101', from: 'warning', to: 'alert' }],
    longest: {
      model: '<script>x</script>',
      status: 'alert' as const,
      since: '2026-10-05T06:15:00.000Z',
      minutes: 3060,
    },
    rows: [
      {
        modelId: 'm1',
        model: '<script>x</script>',
        status: 'alert' as const,
        reason: 'Drift',
        worstInput: 'FI-1001',
        outOfRangePct: 24,
        outOfRangeBand: 'crit' as const,
        sdRatio: null,
        sdBand: null,
        warnSd: 1.5,
        criticalSd: 3,
        since: '2026-10-05T06:15:00.000Z',
        openMinutes: 3060,
      },
      {
        modelId: 'm2',
        model: 'FLASH-303',
        status: 'warning' as const,
        reason: 'Residual SD',
        worstInput: null,
        outOfRangePct: 6.5,
        outOfRangeBand: 'warn' as const,
        sdRatio: 2.1,
        sdBand: 'warn' as const,
        warnSd: 1.5,
        criticalSd: 3,
        since: null,
        openMinutes: null,
      },
    ],
  };
  const msg = buildDigestMessage({
    digest,
    workspaceId: 'ws-1',
    at: new Date('2026-10-07T09:15:00.000Z'),
  });

  it('states how many models need attention, with the cutoffs in the legend', () => {
    expect(msg.title).toContain('2 of 12 models need attention');
    expect(msg.bodyText).toContain('24.0 CRIT');
    expect(msg.bodyText).toContain('2.1x WARN');
    expect(msg.bodyText).toContain('1.5x / 3.0x');
    expect(msg.bodyText).toContain(
      'OoR % (live values outside the training range): green < 5%, yellow 5-20%',
    );
    expect(msg.bodyText).not.toContain('PSI');
    expect(msg.bodyText).toContain(
      'Changed this check: TS-101 is critical (was warning)',
    );
    expect(msg.bodyText).toContain('Timestamp: 7 Oct 2026 09:15 UTC');
  });

  it('prints an all-clear line for a recovery-only digest', () => {
    const clear = buildDigestMessage({
      digest: {
        ...digest,
        rows: [],
        alertCount: 0,
        warningCount: 0,
        longest: null,
      },
      workspaceId: 'ws-1',
      at: new Date('2026-10-07T09:15:00.000Z'),
    });
    expect(clear.title).toContain('0 of 12 models need attention — all clear');
  });

  it('draws a Teams ColumnSet row per model, coloured and labelled', () => {
    const card = JSON.stringify(renderTeamsCard(msg));
    expect(card).toContain('"type":"ColumnSet"');
    expect(card).toContain('"color":"Attention"');
    expect(card).toContain('"color":"Warning"');
    // Option A: a graded number is its band dot + value in Teams.
    expect(card).toContain('🔴 24.0');
  });

  it('links every digest row to its own model page in all three renderings', () => {
    const urlFor = (id: string) => `${env.CLIENT_APP_URL}/models/${id}`;
    expect(msg.bodyText).toContain(`  Open FLASH-303: ${urlFor('m2')}`);
    const card = JSON.stringify(renderTeamsCard(msg));
    expect(card).toContain(`"url":"${urlFor('m1')}"`);
    expect(card).toContain(`"url":"${urlFor('m2')}"`);
    expect(card.match(/"type":"ActionSet"/g)).toHaveLength(2);
    const { html } = renderEmail(msg);
    expect(html).toContain(`href="${urlFor('m1')}"`);
    expect(html).toContain(`href="${urlFor('m2')}"`);
  });

  it('puts the links UNDER the table, each after a one-line description', () => {
    const body = msg.bodyText;
    const tableEnd = body.lastIndexOf('| FLASH-303');
    const models = body.indexOf('Models:');
    expect(models).toBeGreaterThan(tableEnd);
    // Worst-graded metric wins: TS row is OoR CRIT; FLASH-303's two
    // metrics are both WARN, so the first (OoR) is shown.
    expect(body).toContain('FLASH-303 — WARNING · Residual SD · OoR 6.5% WARN');
    expect(body).toContain('ALERT · Drift · OoR 24.0% CRIT on FI-1001');

    const card = JSON.stringify(renderTeamsCard(msg));
    expect(card).toContain('"title":"Open FLASH-303"');
    // No button column left inside the table rows.
    expect(card.indexOf('"type":"ActionSet"')).toBeGreaterThan(
      card.lastIndexOf('"type":"ColumnSet"'),
    );

    const { html } = renderEmail(msg);
    expect(html.indexOf('Open FLASH-303')).toBeGreaterThan(
      html.indexOf('</table>'),
    );
    // Model name in the button is escaped too.
    expect(html).toContain('Open &lt;script&gt;x&lt;/script&gt;');
  });

  it('draws an e-mail <table> and escapes user-controlled model names', () => {
    const { html, text } = renderEmail(msg);
    expect(html).toContain('<table');
    expect(html).toContain('&lt;script&gt;x&lt;/script&gt;');
    expect(html).not.toContain('<script>');
    expect(text).toBe(msg.bodyText);
  });

  it('says how long each model has been in its status, and which is longest', () => {
    // 3060 minutes = 2d 3h, since 5 Oct 06:15 UTC.
    expect(msg.bodyText).toContain(
      'Longest: <script>x</script> — ALERT for 2d 3h, since 5 Oct 2026 06:15 UTC',
    );
    expect(msg.bodyText).toMatch(/\| Since +\|/);
    expect(msg.bodyText).toContain('since 5 Oct 2026 06:15 UTC (2d 3h)');
    // A row with no known since-time shows a dash and no "since" phrase.
    expect(msg.bodyText).not.toContain(
      'FLASH-303 — WARNING · Residual SD · OoR 6.5% WARN · since',
    );

    const card = JSON.stringify(renderTeamsCard(msg));
    expect(card).toContain('"text":"Since"');
    expect(card).toContain('"text":"2d 3h"');
    expect(card).toContain('Longest: <script>x</script> — ALERT for 2d 3h');

    const { html } = renderEmail(msg);
    expect(html).toContain(
      'Longest: &lt;script&gt;x&lt;/script&gt; — ALERT for 2d 3h',
    );
    expect(html.indexOf('Longest:')).toBeLessThan(html.indexOf('<table'));
  });

  it('keeps the Teams header and data rows the same width', () => {
    const card = renderTeamsCard(msg) as {
      attachments: {
        content: { body: { type: string; columns?: unknown[] }[] };
      }[];
    };
    const sets = card.attachments[0].content.body.filter(
      (b) => b.type === 'ColumnSet',
    );
    const widths = new Set(sets.map((b) => b.columns?.length));
    expect(widths.size).toBe(1);
  });

  it('gives Status and Reason their own Teams columns, same order as the text table', () => {
    const card = renderTeamsCard(msg) as {
      attachments: {
        content: {
          body: {
            type: string;
            columns?: { items: { text: string }[] }[];
          }[];
        };
      }[];
    };
    const sets = card.attachments[0].content.body.filter(
      (b) => b.type === 'ColumnSet',
    );
    const texts = (i: number) =>
      (sets[i].columns ?? []).map((c) => c.items[0].text);
    expect(texts(0)).toEqual([
      'Model',
      'Status',
      'Since',
      'Reason',
      'Worst input',
      'OoR %',
      'SD ratio',
    ]);
    expect(texts(1).slice(1, 4)).toEqual(['🔴 ALERT', '2d 3h', '📈 Drift']);
  });

  it('single-event Teams card: tone emoji on the title, icon facts, the hint', () => {
    const one = buildNotificationMessage({
      modelId: 'm1',
      modelName: 'TS-101',
      workspaceName: 'ROC',
      axis: 'MONITORING',
      title: 'TS-101 is critical',
      detail: 'warning -> alert (Input outside training range)',
      severity: 'CRITICAL',
      at: new Date('2026-11-11T01:10:00Z'),
      tone: 'critical',
      hint: 'Predictions may be unreliable — check the input tags.',
    });
    const card = JSON.stringify(renderTeamsCard(one));
    expect(card).toContain('"text":"🔴 TS-101 is critical"');
    expect(card).toContain('"title":"🏭 Workspace","value":"ROC"');
    expect(card).toContain(
      '"title":"🔀 What changed","value":"warning → alert (Input outside training range)"',
    );
    expect(card).toContain('"title":"👉 Next"');
    expect(card).toContain('"title":"🕒 Time","value":"11 Nov 2026 01:10 UTC"');
    // The stored title itself stays plain — the bell reads it.
    expect(one.title).toBe('TS-101 is critical');
  });

  it('still renders a legacy payload that has no digest field', () => {
    const legacy = { title: 't', bodyText: 'a\nb', modelUrl: 'u' };
    expect(renderEmail(legacy).html).toContain('a<br/>b');
    expect(JSON.stringify(renderTeamsCard(legacy))).not.toContain('ColumnSet');
  });
});

describe('parseNotificationBody — the bell reads the alert back (MODEL-SERVE-039)', () => {
  const base = {
    modelId: 'model-1',
    modelName: 'Lab Quality-1 Soft Sensor',
    workspaceName: 'Plant A',
    axis: 'DEPLOY' as const,
    title: 'Lab Quality-1 Soft Sensor: deploy failed',
    detail: 'running -> error (deploy failed)',
    severity: 'CRITICAL' as const,
    at: new Date('2026-10-22T01:29:00Z'),
  };

  it('returns every field the builder wrote, and ignores the Model and link lines', () => {
    const msg = buildNotificationMessage({
      ...base,
      rawDetailSuffix: 'PI returned no current reading for these mapped tags.',
    });
    expect(parseNotificationBody(msg.bodyText)).toEqual({
      workspace: 'Plant A',
      detail: 'running -> error (deploy failed)',
      reason: 'PI returned no current reading for these mapped tags.',
      frozen: null,
      timestamp: '22 Oct 2026 01:29 UTC',
    });
  });

  it('reads the Frozen line and leaves Reason null when none was given', () => {
    const msg = buildNotificationMessage({
      ...base,
      axis: 'MONITORING',
      detail: 'normal -> frozen',
      frozenColumns: [{ column: 'TI-101', flatMinutes: 90 }],
    });
    const parsed = parseNotificationBody(msg.bodyText);
    // A tag block: the count, then one tag per line.
    expect(parsed.frozen).toBe('1 tag not moving\n• TI-101 (flat 90min)');
    expect(parsed.reason).toBeNull();
  });

  it('keeps a multi-line Reason whole and does not swallow the link into Timestamp', () => {
    const msg = buildNotificationMessage({
      ...base,
      rawDetailSuffix: 'first line\nsecond line',
    });
    const parsed = parseNotificationBody(msg.bodyText);
    expect(parsed.reason).toBe('first line\nsecond line');
    expect(parsed.timestamp).toBe('22 Oct 2026 01:29 UTC');
  });

  it('gives all nulls for text the builder never wrote', () => {
    expect(parseNotificationBody('')).toEqual({
      workspace: null,
      detail: null,
      reason: null,
      frozen: null,
      timestamp: null,
    });
    expect(parseNotificationBody('something else\nentirely')).toEqual({
      workspace: null,
      detail: null,
      reason: null,
      frozen: null,
      timestamp: null,
    });
  });
});

describe('buildDataSourceMessage', () => {
  const at = new Date('2026-11-16T03:00:00.000Z');

  it('says which source, where, and what to do — in the labels the card already reads', () => {
    const msg = buildDataSourceMessage({
      notice: 'DOWN',
      sourceName: 'Plant PI',
      workspaceName: 'Olefins Unit',
      health: 'CONNECTION_FAILED',
      fetchFailingModels: 0,
      at,
    });
    expect(msg.title).toBe(
      'SoftSensor — data source "Plant PI" is not delivering data',
    );
    const f = parseNotificationBody(msg.bodyText);
    expect(f.workspace).toBe('Olefins Unit');
    expect(f.detail).toBe('Cannot connect to the data source.');
    expect(f.timestamp).toContain('16 Nov 2026');
    expect(msg.tone).toBe('critical');
    expect(msg.hint).toContain('Data Sources');
  });

  it('names how many models are affected when it connects but cannot fetch', () => {
    const msg = buildDataSourceMessage({
      notice: 'DOWN',
      sourceName: 'Plant PI',
      workspaceName: 'Olefins Unit',
      health: 'FETCH_FAILED',
      fetchFailingModels: 2,
      at,
    });
    expect(parseNotificationBody(msg.bodyText).detail).toBe(
      'Connects, but 2 deployed models cannot read data from it.',
    );
  });

  it('back online is good news with nothing to do', () => {
    const msg = buildDataSourceMessage({
      notice: 'RECOVERED',
      sourceName: 'Plant PI',
      workspaceName: 'Olefins Unit',
      health: 'CONNECTED',
      fetchFailingModels: 0,
      at,
    });
    expect(msg.title).toBe(
      'SoftSensor — data source "Plant PI" is back online',
    );
    expect(msg.tone).toBe('good');
    expect(msg.hint).toBeNull();
  });

  it('carries no host, login or connector text, and redacts a URL typed into a name', () => {
    const msg = buildDataSourceMessage({
      notice: 'DOWN',
      sourceName: 'PI at https://pi.internal.example/piwebapi',
      workspaceName: 'Olefins Unit',
      health: 'CONNECTION_FAILED',
      fetchFailingModels: 0,
      at,
    });
    const everything = JSON.stringify(msg);
    expect(everything).not.toContain('pi.internal.example');
    expect(everything).toContain('[redacted url]');
  });

  it('the Teams card opens the data sources page, not "Open model"', () => {
    const msg = buildDataSourceMessage({
      notice: 'DOWN',
      sourceName: 'Plant PI',
      workspaceName: 'Olefins Unit',
      health: 'CONNECTION_FAILED',
      fetchFailingModels: 0,
      at,
    });
    const card = JSON.stringify(renderTeamsCard(msg));
    expect(card).toContain('Open data sources');
    expect(card).not.toContain('Open model');
    expect(card).toContain('/data-sources');
    // An ordinary model alert still says "Open model".
    expect(
      JSON.stringify(
        renderTeamsCard({ title: 't', bodyText: 'b', modelUrl: 'u' }),
      ),
    ).toContain('Open model');
  });
});

describe('tag lists in a notification (one per line, drawn as a grid)', () => {
  const TAGS = [
    'AI001A2.PV',
    'AI001B2.PV',
    'AI206.PV',
    'FI001.PV',
    'FI003.PV',
    'FIC107R.PV',
    'FIC114A.PV',
    'Reflux_ratio_per_total_feed_of_Quench_oil_tower',
  ];
  const LEAD =
    "PI is reachable but returned no current reading for any of this model's 8 feature column(s):";
  const base = {
    modelId: 'm-1',
    modelName: 'Soft Sensor C',
    workspaceName: 'Plant A',
    axis: 'DEPLOY' as const,
    title: 'Deploy failed',
    detail: 'running -> error (deploy failed)',
    severity: 'CRITICAL' as const,
    at: new Date('2026-11-17T01:00:00Z'),
  };
  const msg = () =>
    buildNotificationMessage({
      ...base,
      rawDetailSuffix: [LEAD, ...TAGS.map((t) => `• ${t}`)].join('\n'),
    });

  it('the stored body keeps every tag on its own line (readable even as plain text)', () => {
    const lines = msg().bodyText.split('\n');
    expect(lines).toContain(`Reason: ${LEAD}`);
    for (const t of TAGS) expect(lines).toContain(`• ${t}`);
  });

  it('the bell parse still reads the whole Reason, tags included', () => {
    const parsed = parseNotificationBody(msg().bodyText);
    expect(parsed.reason?.split('\n')).toEqual([
      LEAD,
      ...TAGS.map((t) => `• ${t}`),
    ]);
  });

  it('Teams: the Reason fact is just the sentence; the tags are a three-column grid beneath', () => {
    const card = renderTeamsCard(msg()) as {
      attachments: {
        content: { body: Array<Record<string, unknown>> };
      }[];
    };
    const body = card.attachments[0].content.body;
    const facts = (
      body.find((b) => b.type === 'FactSet') as {
        facts: { title: string; value: string }[];
      }
    ).facts;
    expect(facts.find((f) => f.title === '📌 Reason')?.value).toBe(LEAD);
    expect(JSON.stringify(facts)).not.toContain('AI001A2.PV');

    expect(body.some((b) => b.text === '🏷️ Tags (8)')).toBe(true);
    const grid = body.find((b) => b.type === 'ColumnSet') as {
      columns: { items: { text: string; fontType: string }[] }[];
    };
    expect(grid.columns).toHaveLength(3);
    // Every tag once, in reading order down the columns, each its own block.
    expect(grid.columns.flatMap((c) => c.items.map((i) => i.text))).toEqual(
      TAGS,
    );
    expect(grid.columns[0].items[0].fontType).toBe('Monospace');
  });

  it('Teams: a plain-sentence Reason is unchanged — one fact, no grid', () => {
    const card = renderTeamsCard(
      buildNotificationMessage({
        ...base,
        rawDetailSuffix: 'Cannot reach the data source.',
      }),
    ) as {
      attachments: { content: { body: Array<Record<string, unknown>> } }[];
    };
    const body = card.attachments[0].content.body;
    expect(body.some((b) => b.type === 'ColumnSet')).toBe(false);
    expect(JSON.stringify(body)).toContain('Cannot reach the data source.');
  });

  it('Teams: text after the list (what to do next) stays under the grid', () => {
    const card = renderTeamsCard(
      buildNotificationMessage({
        ...base,
        rawDetailSuffix: ['Lead:', '• A', '• B', 'Re-save the dataset.'].join(
          '\n',
        ),
      }),
    ) as {
      attachments: { content: { body: Array<Record<string, unknown>> } }[];
    };
    const body = card.attachments[0].content.body;
    const gridAt = body.findIndex((b) => b.type === 'ColumnSet');
    expect(body[gridAt + 1]).toMatchObject({ text: 'Re-save the dataset.' });
  });

  it('Teams: frozen tags get their own grid, with how long each has been flat', () => {
    const card = renderTeamsCard(
      buildNotificationMessage({
        ...base,
        axis: 'MONITORING',
        detail: 'normal -> frozen',
        frozenColumns: [
          { column: 'TI101', flatMinutes: 90 },
          { column: 'TI102', flatMinutes: null },
        ],
      }),
    ) as {
      attachments: { content: { body: Array<Record<string, unknown>> } }[];
    };
    const body = card.attachments[0].content.body;
    expect(body.some((b) => b.text === '❄️ Frozen tags (2)')).toBe(true);
    const texts = JSON.stringify(body);
    expect(texts).toContain('TI101 (flat 90min)');
    expect(texts).toContain('TI102');
  });

  it('e-mail: the tags are a table, the sentence a paragraph, and nothing is injected', () => {
    const out = renderEmail(
      buildNotificationMessage({
        ...base,
        rawDetailSuffix: ['Lead:', '• <script>x</script>', '• B'].join('\n'),
      }),
    );
    expect(out.html).toContain('<table');
    expect(out.html).toContain('&lt;script&gt;');
    expect(out.html).not.toContain('<script>');
    // The text part stays a plain, bulleted list.
    expect(out.text).toContain('• B');
  });

  it('e-mail: a message with no tag list renders as before (no table)', () => {
    const out = renderEmail(
      buildNotificationMessage({ ...base, rawDetailSuffix: 'Plain reason.' }),
    );
    expect(out.html).not.toContain('<table');
    expect(out.html).toContain('Plain reason.');
  });

  it('e-mail: the 21-tag message becomes seven rows of three', () => {
    const many = Array.from({ length: 21 }, (_, i) => `TAG_${i + 1}`);
    const out = renderEmail(
      buildNotificationMessage({
        ...base,
        rawDetailSuffix: ['Lead:', ...many.map((t) => `• ${t}`)].join('\n'),
      }),
    );
    expect(out.html.match(/<tr>/g)).toHaveLength(7);
    for (const t of many) expect(out.html).toContain(t);
  });
});
