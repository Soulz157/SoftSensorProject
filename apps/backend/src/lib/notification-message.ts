import {
  TAG_BULLET,
  inColumns,
  readTagBlock,
  writeTagBlock,
} from './notification-tags';
import { env } from '@/config/env.config';
import { redactUrls } from './redact-urls';
import type { HealthReason, HealthStatus } from './model-health';
import type { DeployStatus } from './deploy-status';
import {
  monitoringStatusFromHealth,
  type EffectiveProdStatus,
} from './notification-monitoring-status';
import { formatHealthReason } from './notification-health-reason-label';
import { statusChangeSentence } from './notification-headline';
import type { DataSourceNotice } from './data-source-notify';
import type {
  DigestBand,
  DigestData,
  DigestRow,
  DigestThresholds,
} from './notification-digest';
import type { DailySummaryData, DailyNow } from './notification-daily-summary';

/**
 * MODEL-SERVE-022-T04. ONE message builder, rendered by two channel-specific
 * functions below — D02's one-decider rule extended to wording: every
 * channel says the same thing about the same transition.
 */
export interface NotificationMessageInput {
  /** Null for a "send test notification" — no real model is behind it. */
  modelId: string | null;
  modelName: string;
  workspaceName: string;
  /** Null for a discrete event with no axis reading (e.g. VERSION_PROMOTED). */
  axis: 'DEPLOY' | 'MONITORING' | null;
  title: string;
  /** Human sentence for the transition, e.g. "Warning -> Alert (source
   *  unreachable)" or "Retrain succeeded — v4 staged". Built by the caller,
   *  since only it knows which event this is. */
  detail: string;
  severity: 'INFO' | 'WARNING' | 'CRITICAL';
  frozenColumns?: { column: string; flatMinutes: number | null }[];
  /** Any free text that may carry a presigned URL (failureReason,
   *  preflightReason) — REDACTED HERE, once, so every caller gets the same
   *  guarantee rather than remembering to call redactUrls itself (V02). */
  rawDetailSuffix?: string | null;
  at: Date;
  tone?: NotificationTone;
  hint?: string | null;
}

export interface RenderedMessage {
  title: string;
  bodyText: string;
  /** Pre-redacted, ready to persist as `NotificationDelivery.payload` —
   *  the row is itself a sink (V02), so redaction happens before this
   *  object is ever returned, not after. */
  modelUrl: string;
  /** MODEL-SERVE-031. Present only on a workspace digest — the structured
   *  rows the Teams/e-mail renderers turn into a table. `bodyText` always
   *  carries the plain-text version, so a payload stored before this field
   *  existed (or a channel that cannot draw a table) still renders. */
  digest?: DigestData;
  /** Present only on a daily summary — rendered as its own table. */
  daily?: DailySummaryData;
  /** Single-event cards only: drives the Teams status emoji. Absent on
   *  payloads stored before it existed (the card then shows no emoji). */
  tone?: NotificationTone;
  /** Single-event cards only: "what to do next", when there is one. */
  hint?: string | null;
  /** Single-event cards only: the button's label. Absent = "Open model". */
  actionLabel?: string;
}

export type NotificationTone = 'critical' | 'warning' | 'good' | 'info';

// ── Teams emoji (option A, 2026-11-11) ─────────────────────────────────────
// Teams-only presentation: titles, the bell and the plain-text body never
// carry these, so nothing that parses or stores wording changes.

const TONE_EMOJI: Record<NotificationTone, string> = {
  critical: '🔴',
  warning: '🟡',
  good: '🟢',
  info: 'ℹ️',
};
const STATUS_EMOJI: Record<string, string> = {
  alert: '🔴',
  warning: '🟡',
  frozen: '❄️',
  normal: '🟢',
  offline: '⚫',
};
const REASON_EMOJI: Record<string, string> = {
  Drift: '📈',
  'Residual SD': '📉',
  'Source down': '🔌',
  Frozen: '🧊',
  Stale: '⏳',
  'No predictions': '🚫',
  'Bad data': '⚠️',
};
const STATUS_LEGEND = '🔴 critical · 🟡 warning · ❄️ frozen · 🟢 normal';
const KPI_EMOJI: Record<string, string> = {
  Watched: '📊',
  Alerted: '🚨',
  'Still alerting': '🔴',
  Recovered: '✅',
  'Reached critical': '🔥',
};

function withEmoji(emoji: string | undefined, text: string): string {
  return emoji ? `${emoji} ${text}` : text;
}
/** "ALERT" -> "🔴 ALERT"; the word stays for readers who skip colour. */
function statusText(word: string | null): string {
  return word === null
    ? '—'
    : withEmoji(STATUS_EMOJI[word], word.toUpperCase());
}
function reasonText(reason: string): string {
  return withEmoji(REASON_EMOJI[reason], reason);
}
/** A graded number as its band dot + value ("🔴 24.3"). */
function bandText(c: { text: string; band: DigestBand | null }): string {
  return c.band ? `${BAND_DOT[c.band]} ${c.text}` : c.text;
}

const MONTH_NAMES = [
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

/** Wall-clock time in UTC — no plant-local timezone field exists on Model,
 *  Workspace or WorkspacePlant today (checked at T01), so plant-local
 *  cannot be shown without inventing one; UTC is the honest single value
 *  available.
 *
 * Rendered as "29 Sep 2026 06:23 UTC" rather than the raw ISO
 * string — a reader opening this from a phone notification or a Teams
 * card should not have to parse `2026-09-29T06:23:21.724Z` themselves.
 * Uses the UTC getters directly (no date library added for one function —
 * this codebase has no date-formatting dependency in the backend). */
function formatTimestamp(at: Date): string {
  const day = at.getUTCDate();
  const month = MONTH_NAMES[at.getUTCMonth()];
  const year = at.getUTCFullYear();
  const hh = String(at.getUTCHours()).padStart(2, '0');
  const mm = String(at.getUTCMinutes()).padStart(2, '0');
  return `${day} ${month} ${year} ${hh}:${mm} UTC`;
}

export function buildNotificationMessage(
  input: NotificationMessageInput,
): RenderedMessage {
  const modelUrl = input.modelId
    ? `${env.CLIENT_APP_URL}/models/${input.modelId}`
    : env.CLIENT_APP_URL;
  const lines: string[] = [
    `Workspace: ${input.workspaceName}`,
    `Model: ${input.modelName}`,
    `Detail: ${input.detail}`,
  ];

  if (input.rawDetailSuffix) {
    lines.push(`Reason: ${redactUrls(input.rawDetailSuffix)}`);
  }

  if (input.frozenColumns && input.frozenColumns.length > 0) {
    const n = input.frozenColumns.length;
    // One tag per line: a model can have a dozen frozen inputs, and a comma
    // sentence of them is exactly what nobody can scan.
    lines.push(
      `Frozen: ${writeTagBlock(
        `${n} tag${n === 1 ? '' : 's'} not moving`,
        input.frozenColumns.map((f) =>
          f.flatMinutes !== null
            ? `${f.column} (flat ${f.flatMinutes}min)`
            : f.column,
        ),
      )}`,
    );
  }

  lines.push(`Timestamp: ${formatTimestamp(input.at)}`);
  lines.push(modelUrl);

  return {
    title: input.title,
    bodyText: lines.join('\n'),
    modelUrl,
    ...(input.tone ? { tone: input.tone } : {}),
    ...(input.hint ? { hint: input.hint } : {}),
  };
}

export interface ParsedNotificationBody {
  workspace: string | null;
  detail: string | null;
  reason: string | null;
  frozen: string | null;
  /** Already formatted by `formatTimestamp`: "22 Oct 2026 01:29 UTC". */
  timestamp: string | null;
}

type BodyKey = keyof ParsedNotificationBody | 'model';

/** The labels `buildNotificationMessage` writes, one per line. */
const BODY_PREFIXES: Array<[string, BodyKey]> = [
  ['Workspace: ', 'workspace'],
  ['Model: ', 'model'],
  ['Detail: ', 'detail'],
  ['Reason: ', 'reason'],
  ['Frozen: ', 'frozen'],
  ['Timestamp: ', 'timestamp'],
];

/**
 * MODEL-SERVE-039. The inverse of `buildNotificationMessage`: reads the
 * stored `bodyText` (already redacted) back into fields, so the in-app bell
 * can show the SAME content the e-mail and Teams alert carried instead of a
 * second wording. A line without a known label continues the field above it
 * (a Reason may span lines); parsing stops at Timestamp, after which only
 * the model link follows. A field the text does not carry is null, so an
 * older or partial payload degrades to "nothing to show", never to a guess.
 */
export function parseNotificationBody(
  bodyText: string,
): ParsedNotificationBody {
  const out: ParsedNotificationBody = {
    workspace: null,
    detail: null,
    reason: null,
    frozen: null,
    timestamp: null,
  };
  let current: BodyKey | null = null;
  for (const line of bodyText.split('\n')) {
    const hit = BODY_PREFIXES.find(([prefix]) => line.startsWith(prefix));
    if (hit) {
      current = hit[1];
      if (current !== 'model') out[current] = line.slice(hit[0].length);
      if (current === 'timestamp') break;
      continue;
    }
    if (current !== null && current !== 'model' && out[current] !== null) {
      out[current] = `${out[current]}\n${line}`;
    }
  }
  return out;
}

/**
 * The five-word vocabulary sentence for a MONITORING transition — shared by
 * every monitoring-axis event so the wording matches the Model Detail badge
 * (D02/D09).
 */
export function monitoringTransitionDetail(
  fromStatus: HealthStatus | null,
  toStatus: HealthStatus,
  toReason: HealthReason | null,
  deploy: DeployStatus | undefined,
): string {
  const toLabel: EffectiveProdStatus = monitoringStatusFromHealth(
    toStatus,
    deploy,
  );
  const reasonLabel = formatHealthReason(toReason);
  const fromLabel: EffectiveProdStatus | null =
    fromStatus !== null ? monitoringStatusFromHealth(fromStatus, deploy) : null;
  const arrow = fromLabel !== null ? `${fromLabel} -> ${toLabel}` : toLabel;
  return reasonLabel ? `${arrow} (${reasonLabel})` : arrow;
}

// ── Teams Workflows (Adaptive Card) ─────────────────────────────────────────

/**
 * D05: a Power Automate / Teams Workflows "webhook request received" URL
 * expects the FLOW's own envelope, not the legacy O365 `{text}` shape — an
 * Adaptive Card inside an `attachments` array is the documented, supported
 * body for that trigger.
 */
/** Tags per Teams row group: three columns read as a table, not a wall. */
const TAG_COLUMNS = 3;

/** A titled grid of tags for an Adaptive Card: a ColumnSet of three columns,
 *  one monospace TextBlock per tag (a line break inside one TextBlock is not
 *  reliable across Teams clients, so each tag is its own block). */
function teamsTagSection(section: {
  title: string;
  tags: string[];
  note: string | null;
}): unknown[] {
  return [
    {
      type: 'TextBlock',
      text: section.title,
      weight: 'Bolder',
      size: 'Small',
      spacing: 'Medium',
      separator: true,
    },
    {
      type: 'ColumnSet',
      columns: inColumns(section.tags, TAG_COLUMNS).map((col) => ({
        type: 'Column',
        width: 'stretch',
        items: col.map((tag) => ({
          type: 'TextBlock',
          text: tag,
          fontType: 'Monospace',
          size: 'Small',
          wrap: true,
          spacing: 'None',
        })),
      })),
    },
    ...(section.note
      ? [
          {
            type: 'TextBlock',
            text: section.note,
            wrap: true,
            isSubtle: true,
            spacing: 'Small',
          },
        ]
      : []),
  ];
}

export function renderTeamsCard(msg: RenderedMessage): unknown {
  if (msg.daily) return renderTeamsDailyCard(msg, msg.daily);
  if (msg.digest) return renderTeamsDigestCard(msg, msg.digest);
  const f = parseNotificationBody(msg.bodyText);
  // A tag list in the Reason or Frozen field is drawn as a grid below the
  // facts instead of one long comma sentence inside a fact row.
  const reasonBlock = f.reason ? readTagBlock(f.reason) : null;
  const frozenBlock = f.frozen ? readTagBlock(f.frozen) : null;
  const tagSections = [
    reasonBlock && {
      title: `🏷️ Tags (${reasonBlock.tags.length})`,
      tags: reasonBlock.tags,
      note: reasonBlock.tail,
    },
    frozenBlock && {
      title: `❄️ Frozen tags (${frozenBlock.tags.length})`,
      tags: frozenBlock.tags,
      note: frozenBlock.tail,
    },
  ].filter((x): x is { title: string; tags: string[]; note: string | null } =>
    Boolean(x),
  );
  const facts = [
    f.workspace && { title: '🏭 Workspace', value: f.workspace },
    f.detail && {
      title: '🔀 What changed',
      value: f.detail.replace(/ -> /g, ' → '),
    },
    reasonBlock
      ? { title: '📌 Reason', value: reasonBlock.lead }
      : f.reason && { title: '📌 Reason', value: f.reason },
    frozenBlock
      ? { title: '❄️ Frozen', value: frozenBlock.lead }
      : f.frozen && { title: '❄️ Frozen', value: f.frozen },
    msg.hint && { title: '👉 Next', value: msg.hint },
    f.timestamp && { title: '🕒 Time', value: f.timestamp },
  ].filter((x): x is { title: string; value: string } => Boolean(x));
  return {
    type: 'message',
    attachments: [
      {
        contentType: 'application/vnd.microsoft.card.adaptive',
        content: {
          $schema: 'http://adaptivecards.io/schemas/adaptive-card.json',
          type: 'AdaptiveCard',
          version: '1.4',
          // Teams draws cards at a narrow fixed width by default, which
          // wraps every table cell; Full uses the whole chat column.
          msteams: { width: 'Full' },
          body: [
            {
              type: 'TextBlock',
              text: withEmoji(msg.tone && TONE_EMOJI[msg.tone], msg.title),
              weight: 'Bolder',
              size: 'Medium',
              wrap: true,
            },
            // An older or unlabelled body falls back to its plain text.
            facts.length > 0
              ? { type: 'FactSet', facts }
              : { type: 'TextBlock', text: msg.bodyText, wrap: true },
            ...tagSections.flatMap(teamsTagSection),
          ],
          actions: [
            {
              type: 'Action.OpenUrl',
              title: msg.actionLabel ?? 'Open model',
              url: msg.modelUrl,
            },
          ],
        },
      },
    ],
  };
}

// ── E-mail ───────────────────────────────────────────────────────────────

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** A run of tag lines as a 3-column table (inline styles: e-mail clients strip
 *  <style>). Table cells, not CSS columns, which Outlook ignores. */
function tagTableHtml(tags: string[]): string {
  const cols = inColumns(tags, TAG_COLUMNS);
  const rows = Math.max(...cols.map((c) => c.length));
  const cell = (tag: string | undefined) =>
    `<td style="padding:2px 18px 2px 0;font-family:Consolas,Menlo,monospace;font-size:13px;vertical-align:top">${
      tag ? escapeHtml(tag) : ''
    }</td>`;
  const body = Array.from(
    { length: rows },
    (_, r) => `<tr>${cols.map((c) => cell(c[r])).join('')}</tr>`,
  ).join('');
  return `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:4px 0 8px 12px;border-collapse:collapse">${body}</table>`;
}

/** The plain-text body as HTML: lines as before, but each run of "• tag"
 *  lines becomes a table so a long tag list is a grid, not a column of 21. */
function renderBodyHtml(bodyText: string): string {
  const out: string[] = [];
  let tags: string[] = [];
  let text: string[] = [];
  const flushText = () => {
    if (text.length > 0) out.push(`<p>${text.join('<br/>')}</p>`);
    text = [];
  };
  const flushTags = () => {
    if (tags.length > 0) out.push(tagTableHtml(tags));
    tags = [];
  };
  for (const line of bodyText.split('\n')) {
    if (line.startsWith(TAG_BULLET)) {
      flushText();
      tags.push(line.slice(TAG_BULLET.length).trim());
    } else {
      flushTags();
      text.push(escapeHtml(line));
    }
  }
  flushTags();
  flushText();
  return out.join('');
}

export function renderEmail(msg: RenderedMessage): {
  html: string;
  text: string;
} {
  if (msg.daily) {
    return {
      text: msg.bodyText,
      html: renderDailyHtml(msg.title, msg.daily),
    };
  }
  if (msg.digest) {
    return {
      text: msg.bodyText,
      html: renderDigestHtml(msg.title, msg.digest),
    };
  }
  return {
    text: msg.bodyText,
    html: `<p><strong>${escapeHtml(msg.title)}</strong></p>${renderBodyHtml(msg.bodyText)}`,
  };
}

// ── Workspace digest (MODEL-SERVE-031) ─────────────────────────────────────

const BAND_LABEL: Record<DigestBand, string> = {
  ok: 'OK',
  warn: 'WARN',
  crit: 'CRIT',
};
const BAND_TEAMS_COLOR: Record<DigestBand, string> = {
  ok: 'Good',
  warn: 'Warning',
  crit: 'Attention',
};
// Inline-style colours for e-mail clients, which strip <style> blocks.
const BAND_HEX: Record<DigestBand, string> = {
  ok: '#15803d',
  warn: '#b45309',
  crit: '#b91c1c',
};
const BAND_DOT: Record<DigestBand, string> = {
  ok: '🟢',
  warn: '🟡',
  crit: '🔴',
};

/** Per-model deep link, resolved at render time from the row's `modelId` so
 *  a payload stored before this existed still gets buttons. */
function digestModelUrl(modelId: string): string {
  return `${env.CLIENT_APP_URL}/models/${modelId}`;
}

const BAND_RANK: Record<DigestBand, number> = { ok: 0, warn: 1, crit: 2 };

/** One-line description shown above each model's button under the table:
 *  status, reason, and the single worst-graded metric (the one that most
 *  explains the status). Shared by text, Teams and e-mail. */
function rowDescription(r: DigestRow): string {
  const parts = [`${r.model} — ${r.status.toUpperCase()}`, r.reason];
  const candidates: { band: DigestBand; text: string }[] = [];
  if (r.outOfRangeBand && r.outOfRangePct !== null) {
    candidates.push({
      band: r.outOfRangeBand,
      text: `OoR ${r.outOfRangePct.toFixed(1)}% ${BAND_LABEL[r.outOfRangeBand]}${r.worstInput ? ` on ${r.worstInput}` : ''}`,
    });
  }
  if (r.sdBand && r.sdRatio !== null) {
    const band =
      r.warnSd !== null && r.criticalSd !== null
        ? ` (band ${r.warnSd.toFixed(1)}x / ${r.criticalSd.toFixed(1)}x)`
        : '';
    // The status is graded by the share of points beyond each band; say that
    // share when the row carries it, with the worst point beside it.
    const share =
      r.sdPoints && r.sdOverCritical !== null && r.sdOverCritical !== undefined
        ? `${r.sdOverCritical}/${r.sdPoints} points beyond ${r.criticalSd !== null ? `${r.criticalSd.toFixed(1)}x` : 'the critical band'}, `
        : '';
    candidates.push({
      band: r.sdBand,
      text: `Residual ${share}worst ${r.sdRatio.toFixed(1)}x SD ${BAND_LABEL[r.sdBand]}${band}`,
    });
  }
  const worst = candidates.reduce<(typeof candidates)[number] | null>(
    (w, c) => (w === null || BAND_RANK[c.band] > BAND_RANK[w.band] ? c : w),
    null,
  );
  if (worst) parts.push(worst.text);
  const since = sinceText(r);
  if (since) parts.push(since);
  return parts.join(' · ');
}

/** "45m", "3h 20m", "2d 4h" — how long a model has been in its status. */
function fmtDuration(minutes: number | null): string {
  if (minutes === null) return '—';
  if (minutes < 60) return `${minutes}m`;
  if (minutes < 1440) return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
  return `${Math.floor(minutes / 1440)}d ${Math.floor((minutes % 1440) / 60)}h`;
}

function sinceText(r: {
  since: string | null;
  openMinutes: number | null;
}): string | null {
  if (r.since === null) return null;
  return `since ${formatTimestamp(new Date(r.since))} (${fmtDuration(r.openMinutes)})`;
}

/** "Longest: TS — ALERT for 2d 4h, since 5 Oct 2026 06:23 UTC". */
function longestLine(d: DigestData): string | null {
  if (!d.longest) return null;
  const l = d.longest;
  return `Longest: ${l.model} — ${l.status.toUpperCase()} for ${fmtDuration(l.minutes)}, since ${formatTimestamp(new Date(l.since))}`;
}

function fmtNum(v: number | null, digits: number, suffix = ''): string {
  return v === null ? '—' : `${v.toFixed(digits)}${suffix}`;
}

interface DigestCell {
  text: string;
  band: DigestBand | null;
}

/** One row as display cells — the single place number formatting lives, so
 *  the text, Teams and e-mail tables cannot disagree. */
function digestCells(r: DigestRow): DigestCell[] {
  const band =
    r.warnSd !== null && r.criticalSd !== null
      ? `${r.warnSd.toFixed(1)}x / ${r.criticalSd.toFixed(1)}x`
      : '—';
  return [
    { text: r.model, band: null },
    { text: r.status.toUpperCase(), band: null },
    { text: fmtDuration(r.openMinutes), band: null },
    { text: r.reason, band: null },
    { text: r.worstInput ?? '—', band: null },
    { text: fmtNum(r.outOfRangePct, 1), band: r.outOfRangeBand },
    { text: fmtNum(r.sdRatio, 1, 'x'), band: r.sdBand },
    { text: band, band: null },
  ];
}

const DIGEST_HEADERS = [
  'Model',
  'Status',
  'Since',
  'Reason',
  'Worst input',
  'OoR %',
  'SD ratio',
  'Band (warn/crit)',
];

function cellText(c: DigestCell): string {
  return c.band ? `${c.text} ${BAND_LABEL[c.band]}` : c.text;
}

function legendLines(d: { legend: DigestThresholds }): string[] {
  const l = d.legend;
  return [
    'Band legend (green OK / yellow WARN / red CRIT):',
    `OoR % (live values outside the training range): green < ${l.outOfRangeWarnPct}%, yellow ${l.outOfRangeWarnPct}-${l.outOfRangeCriticalPct}%, red >= ${l.outOfRangeCriticalPct}%`,
    'SD ratio (live SD / baseline SD): green < warn, yellow warn to < crit, red >= crit (the warn/crit band is set per model)',
  ];
}

function digestHeadline(d: DigestData): string {
  const parts: string[] = [];
  if (d.alertCount > 0) parts.push(`${d.alertCount} alert`);
  if (d.warningCount > 0) parts.push(`${d.warningCount} warning`);
  if (d.frozenCount > 0) parts.push(`${d.frozenCount} frozen`);
  if (d.offlineCount > 0) parts.push(`${d.offlineCount} offline`);
  const issues = d.rows.length;
  if (issues === 0) {
    return `${d.workspaceName}: 0 of ${d.total} models need attention — all clear`;
  }
  return `${d.workspaceName}: ${issues} of ${d.total} models need attention (${parts.join(', ')})`;
}

function changeLines(d: DigestData): string[] {
  if (d.changes.length === 0) return [];
  return [
    `Changed this check: ${d.changes
      .map((c) => statusChangeSentence(c.model, c.from, c.to))
      .join(' · ')}`,
  ];
}

/**
 * A data source going down / coming back. Carries only what the reader
 * already knows — the source's NAME, the workspace, a fixed sentence — never
 * its host, login or the connector's error text, which can echo a connection
 * string. The name is user-typed, so it still goes through `redactUrls`.
 */
export function buildDataSourceMessage(input: {
  notice: DataSourceNotice;
  sourceName: string;
  workspaceName: string;
  health: 'CONNECTION_FAILED' | 'FETCH_FAILED' | 'CONNECTED';
  /** Deployed models that cannot read from it (FETCH_FAILED). */
  fetchFailingModels: number;
  at: Date;
}): RenderedMessage {
  const name = redactUrls(input.sourceName);
  const modelUrl = `${env.CLIENT_APP_URL}/data-sources`;
  const down = input.notice === 'DOWN';

  let detail: string;
  if (!down) {
    detail = 'Connecting again; data is flowing.';
  } else if (input.health === 'FETCH_FAILED') {
    const n = input.fetchFailingModels;
    detail = `Connects, but ${n} deployed model${n === 1 ? '' : 's'} cannot read data from it.`;
  } else {
    detail = 'Cannot connect to the data source.';
  }

  const lines = [
    `Workspace: ${redactUrls(input.workspaceName)}`,
    `Detail: ${detail}`,
    `Timestamp: ${formatTimestamp(input.at)}`,
    modelUrl,
  ];
  return {
    title: down
      ? `SoftSensor — data source "${name}" is not delivering data`
      : `SoftSensor — data source "${name}" is back online`,
    bodyText: lines.join('\n'),
    modelUrl,
    tone: down ? 'critical' : 'good',
    hint: down
      ? 'Check the data source in Data Sources; plant statuses are unreliable until it is back.'
      : null,
    actionLabel: 'Open data sources',
  };
}

export function buildDigestMessage(input: {
  digest: DigestData;
  workspaceId: string;
  at: Date;
}): RenderedMessage {
  const d = input.digest;
  const title = `SoftSensor monitoring — ${digestHeadline(d)}`;
  const modelUrl = `${env.CLIENT_APP_URL}/workspaces/${input.workspaceId}`;

  const lines: string[] = [digestHeadline(d)];
  const longest = longestLine(d);
  if (longest) lines.push(longest);
  if (d.rows.length > 0) {
    const table = [
      DIGEST_HEADERS,
      ...d.rows.map((r) => digestCells(r).map(cellText)),
    ];
    const widths = DIGEST_HEADERS.map((_, i) =>
      Math.max(...table.map((row) => row[i].length)),
    );
    const fmt = (row: string[]) =>
      `| ${row.map((c, i) => c.padEnd(widths[i])).join(' | ')} |`;
    lines.push('', fmt(table[0]));
    lines.push(`|${widths.map((w) => '-'.repeat(w + 2)).join('|')}|`);
    for (const row of table.slice(1)) lines.push(fmt(row));
  }
  if (d.rows.length > 0) {
    lines.push('', 'Models:');
    for (const r of d.rows) {
      lines.push(rowDescription(r));
      lines.push(`  Open ${r.model}: ${digestModelUrl(r.modelId)}`);
    }
  }
  lines.push('', ...legendLines(d));
  const changes = changeLines(d);
  if (changes.length > 0) lines.push('', ...changes);
  lines.push('', `Timestamp: ${formatTimestamp(input.at)}`, modelUrl);

  return { title, bodyText: lines.join('\n'), modelUrl, digest: d };
}

/** Teams table header cell: bold, accent-coloured text on the shaded
 *  `emphasis` band the header ColumnSet sets. */
const HEADER_CELL = { weight: 'Bolder', color: 'Accent' } as const;

function renderTeamsDigestCard(msg: RenderedMessage, d: DigestData): unknown {
  // Relative weights: the model name gets the most room.
  const col = (
    text: string,
    opts: Record<string, unknown> = {},
    width: number = 2,
  ) => ({
    type: 'Column',
    width,
    items: [{ type: 'TextBlock', text, wrap: true, size: 'Small', ...opts }],
  });
  const header = {
    type: 'ColumnSet',
    style: 'emphasis',
    columns: [
      ...[
        'Model',
        'Status',
        'Since',
        'Reason',
        'Worst input',
        'OoR %',
        'SD ratio',
      ].map((h, i) => col(h, HEADER_CELL, i === 0 ? 4 : 2)),
    ],
  };
  const rows = d.rows.map((r) => {
    const cells = digestCells(r);
    const bandCol = (c: DigestCell) =>
      col(bandText(c), c.band ? { color: BAND_TEAMS_COLOR[c.band] } : {});
    const sdBand =
      r.warnSd !== null && r.criticalSd !== null
        ? ` (${r.warnSd.toFixed(1)}/${r.criticalSd.toFixed(1)})`
        : '';
    return {
      type: 'ColumnSet',
      separator: true,
      columns: [
        col(r.model, {}, 4),
        col(statusText(r.status)),
        col(cells[2].text),
        col(reasonText(cells[3].text)),
        col(cells[4].text),
        bandCol(cells[5]),
        col(
          `${bandText(cells[6])}${sdBand}`,
          cells[6].band ? { color: BAND_TEAMS_COLOR[cells[6].band] } : {},
        ),
      ],
    };
  });
  // Under the table: one block per model — description, then its button.
  const modelBlocks =
    d.rows.length === 0
      ? []
      : [
          {
            type: 'TextBlock',
            text: 'Models',
            weight: 'Bolder',
            spacing: 'Medium',
            wrap: true,
          },
          ...d.rows.map((r) => ({
            type: 'Container',
            spacing: 'Small',
            items: [
              {
                type: 'TextBlock',
                text: rowDescription(r),
                wrap: true,
                size: 'Small',
              },
              {
                type: 'ActionSet',
                actions: [
                  {
                    type: 'Action.OpenUrl',
                    title: `Open ${r.model}`,
                    url: digestModelUrl(r.modelId),
                  },
                ],
              },
            ],
          })),
        ];
  const footer = [
    ...changeLines(d),
    ...(d.rows.length > 0 ? [STATUS_LEGEND] : []),
    ...legendLines(d),
    `Timestamp: ${
      msg.bodyText
        .split('\n')
        .find((l) => l.startsWith('Timestamp: '))
        ?.slice(11) ?? ''
    }`,
  ].map((text) => ({
    type: 'TextBlock',
    text,
    wrap: true,
    size: 'Small',
    isSubtle: true,
  }));

  return {
    type: 'message',
    attachments: [
      {
        contentType: 'application/vnd.microsoft.card.adaptive',
        content: {
          $schema: 'http://adaptivecards.io/schemas/adaptive-card.json',
          type: 'AdaptiveCard',
          version: '1.4',
          // Teams draws cards at a narrow fixed width by default, which
          // wraps every table cell; Full uses the whole chat column.
          msteams: { width: 'Full' },
          body: [
            {
              type: 'TextBlock',
              text: withEmoji(d.rows.length > 0 ? '🚨' : '✅', msg.title),
              weight: 'Bolder',
              size: 'Medium',
              wrap: true,
            },
            ...(longestLine(d)
              ? [
                  {
                    type: 'TextBlock',
                    text: `⏱️ ${longestLine(d)}`,
                    wrap: true,
                    weight: 'Bolder',
                    color: 'Attention',
                  },
                ]
              : []),
            ...(d.rows.length > 0 ? [header, ...rows] : []),
            ...modelBlocks,
            ...footer,
          ],
          actions: [
            {
              type: 'Action.OpenUrl',
              title: 'Open workspace',
              url: msg.modelUrl,
            },
          ],
        },
      },
    ],
  };
}

function openButton(r: Pick<DigestRow, 'modelId' | 'model'>): string {
  return `<a href="${escapeHtml(digestModelUrl(r.modelId))}" style="display:inline-block;padding:4px 12px;border-radius:6px;background:#18181b;color:#ffffff;font-size:12px;text-decoration:none">Open ${escapeHtml(r.model)}</a>`;
}

function renderDigestHtml(title: string, d: DigestData): string {
  const th =
    'style="text-align:left;padding:4px 8px;border-bottom:1px solid #d4d4d8;font-size:12px"';
  const td =
    'style="padding:4px 8px;border-bottom:1px solid #f4f4f5;font-size:13px"';
  const cell = (c: DigestCell): string => {
    const text = escapeHtml(c.text);
    if (!c.band) return `<td ${td}>${text}</td>`;
    return `<td ${td}><span style="color:${BAND_HEX[c.band]};font-weight:600">${BAND_DOT[c.band]} ${text} ${BAND_LABEL[c.band]}</span></td>`;
  };
  const table =
    d.rows.length === 0
      ? ''
      : `<table style="border-collapse:collapse;margin:8px 0"><thead><tr>${DIGEST_HEADERS.map((h) => `<th ${th}>${escapeHtml(h)}</th>`).join('')}</tr></thead><tbody>${d.rows
          .map((r) => `<tr>${digestCells(r).map(cell).join('')}</tr>`)
          .join('')}</tbody></table>`;
  const models =
    d.rows.length === 0
      ? ''
      : `<p style="margin:12px 0 4px;font-weight:600">Models</p>${d.rows
          .map(
            (r) =>
              `<div style="margin:0 0 10px"><div style="font-size:13px;margin-bottom:4px">${escapeHtml(rowDescription(r))}</div>${openButton(r)}</div>`,
          )
          .join('')}`;
  const legend = legendLines(d)
    .map((l) => escapeHtml(l))
    .join('<br/>');
  const changes = changeLines(d)
    .map((l) => `<p>${escapeHtml(l)}</p>`)
    .join('');
  const longest = longestLine(d);
  const longestHtml = longest
    ? `<p style="color:#b91c1c;font-weight:600;margin:4px 0">${escapeHtml(longest)}</p>`
    : '';
  return `<p><strong>${escapeHtml(title)}</strong></p>${longestHtml}${table}${models}<p style="color:#52525b;font-size:12px">${legend}</p>${changes}`;
}

// ── Daily summary (Layer 1) ────────────────────────────────────────────────

function dailyHeadline(d: DailySummaryData): string {
  const k = d.kpi;
  if (k.alerted === 0) {
    return `${d.workspaceName}: all ${k.watched} models normal in the last 24h`;
  }
  return `${d.workspaceName}: ${k.alerted} of ${k.watched} models alerted in the last 24h`;
}

/** "Watched 12 · Alerted 3 · Still alerting 1 · Recovered 2 · Reached critical 1". */
function dailyKpiFacts(
  d: DailySummaryData,
): { title: string; value: string }[] {
  const k = d.kpi;
  return [
    { title: 'Watched', value: String(k.watched) },
    { title: 'Alerted', value: String(k.alerted) },
    { title: 'Still alerting', value: String(k.stillOpen) },
    { title: 'Recovered', value: String(k.recovered) },
    { title: 'Reached critical', value: String(k.reachedCritical) },
  ];
}

const NOW_TEAMS_COLOR: Record<string, string> = {
  alert: 'Attention',
  warning: 'Warning',
  frozen: 'Warning',
  normal: 'Good',
};
const NOW_HEX: Record<string, string> = {
  alert: '#b91c1c',
  warning: '#b45309',
  frozen: '#b45309',
  normal: '#15803d',
};

function nowText(now: DailyNow): string {
  return now === null ? '—' : now.toUpperCase();
}

const DAILY_HEADERS = [
  'Model',
  'Worst',
  'Alerts',
  'Now',
  'Reason',
  'Worst input',
  'OoR %',
  'SD ratio',
  'Last alert',
];

/** Column indexes of DAILY_HEADERS the Teams card shows. */
const TEAMS_DAILY_COLUMNS = [0, 1, 2, 3, 4, 6, 7];
/** Relative Teams column widths, by DAILY_HEADERS index. */
const DAILY_COLUMN_WEIGHT = [4, 2, 2, 2, 3, 2, 2, 2, 3];

/** One daily row as display cells — shared by text, Teams and e-mail. */
function dailyCells(r: DailySummaryData['rows'][number]): DigestCell[] {
  return [
    { text: r.model, band: null },
    { text: r.worst.toUpperCase(), band: null },
    { text: String(r.alerts), band: null },
    { text: nowText(r.now), band: null },
    { text: r.reason, band: null },
    { text: r.worstInput ?? '—', band: null },
    { text: fmtNum(r.outOfRangePct, 1), band: r.outOfRangeBand },
    { text: fmtNum(r.sdRatio, 1, 'x'), band: r.sdBand },
    { text: formatTimestamp(new Date(r.lastAlertAt)), band: null },
  ];
}

function dailyWindowLine(d: DailySummaryData): string {
  return `Window: ${formatTimestamp(new Date(d.windowStart))} – ${formatTimestamp(new Date(d.windowEnd))}`;
}

export function buildDailySummaryMessage(input: {
  daily: DailySummaryData;
  workspaceId: string;
}): RenderedMessage {
  const d = input.daily;
  const title = `SoftSensor daily summary — ${dailyHeadline(d)}`;
  const modelUrl = `${env.CLIENT_APP_URL}/workspaces/${input.workspaceId}`;
  const lines: string[] = [
    dailyHeadline(d),
    dailyKpiFacts(d)
      .map((f) => `${f.title} ${f.value}`)
      .join(' · '),
  ];
  if (d.rows.length > 0) {
    const table = [
      DAILY_HEADERS,
      ...d.rows.map((r) => dailyCells(r).map(cellText)),
    ];
    const widths = DAILY_HEADERS.map((_, i) =>
      Math.max(...table.map((row) => row[i].length)),
    );
    const fmt = (row: string[]) =>
      `| ${row.map((c, i) => c.padEnd(widths[i])).join(' | ')} |`;
    lines.push('', fmt(table[0]));
    lines.push(`|${widths.map((w) => '-'.repeat(w + 2)).join('|')}|`);
    for (const row of table.slice(1)) lines.push(fmt(row));
    lines.push('', 'Models:');
    for (const r of d.rows) {
      lines.push(`  Open ${r.model}: ${digestModelUrl(r.modelId)}`);
    }
    lines.push('', ...legendLines(d));
  }
  lines.push('', dailyWindowLine(d), modelUrl);
  return { title, bodyText: lines.join('\n'), modelUrl, daily: d };
}

function renderTeamsDailyCard(
  msg: RenderedMessage,
  d: DailySummaryData,
): unknown {
  // Relative weights: the model name gets the most room.
  const col = (
    text: string,
    opts: Record<string, unknown> = {},
    width: number = 2,
  ) => ({
    type: 'Column',
    width,
    items: [{ type: 'TextBlock', text, wrap: true, size: 'Small', ...opts }],
  });
  // Teams cards are narrow: drop "Worst input" and "Last alert" (the e-mail
  // and text tables keep all nine).
  const keep = (_: unknown, i: number) => TEAMS_DAILY_COLUMNS.includes(i);
  const header = {
    type: 'ColumnSet',
    style: 'emphasis',
    columns: DAILY_HEADERS.map((h, i) =>
      col(h, HEADER_CELL, DAILY_COLUMN_WEIGHT[i]),
    ).filter(keep),
  };
  const rows = d.rows.map((r) => {
    const cells = dailyCells(r);
    return {
      type: 'ColumnSet',
      separator: true,
      columns: cells.filter(keep).map((c) => {
        const i = cells.indexOf(c);
        const w = DAILY_COLUMN_WEIGHT[i];
        if (i === 1) return col(statusText(r.worst), {}, w);
        if (i === 3) {
          return col(
            statusText(r.now),
            r.now && NOW_TEAMS_COLOR[r.now]
              ? { color: NOW_TEAMS_COLOR[r.now], weight: 'Bolder' }
              : {},
            w,
          );
        }
        if (i === 4) return col(reasonText(c.text), {}, w);
        return col(
          bandText(c),
          c.band ? { color: BAND_TEAMS_COLOR[c.band] } : {},
          w,
        );
      }),
    };
  });
  // One block per model, each with its OWN ActionSet — the digest card's
  // pattern. A single ActionSet would push buttons past Teams' visible-action
  // limit into an overflow menu.
  const buttons =
    d.rows.length === 0
      ? []
      : [
          {
            type: 'TextBlock',
            text: 'Models',
            weight: 'Bolder',
            spacing: 'Medium',
            wrap: true,
          },
          ...d.rows.map((r) => ({
            type: 'Container',
            spacing: 'Small',
            items: [
              {
                type: 'TextBlock',
                text: `${withEmoji(r.now ? STATUS_EMOJI[r.now] : undefined, r.model)} — worst ${statusText(r.worst)}, now ${statusText(r.now)} · ${r.alerts} alert${r.alerts === 1 ? '' : 's'} · 🕒 last ${formatTimestamp(new Date(r.lastAlertAt))}`,
                wrap: true,
                size: 'Small',
              },
              {
                type: 'ActionSet',
                actions: [
                  {
                    type: 'Action.OpenUrl',
                    title: `Open ${r.model}`,
                    url: digestModelUrl(r.modelId),
                  },
                ],
              },
            ],
          })),
        ];
  const footer = [
    ...(d.rows.length > 0 ? [STATUS_LEGEND, ...legendLines(d)] : []),
    dailyWindowLine(d),
  ].map((text) => ({
    type: 'TextBlock',
    text,
    wrap: true,
    size: 'Small',
    isSubtle: true,
  }));

  return {
    type: 'message',
    attachments: [
      {
        contentType: 'application/vnd.microsoft.card.adaptive',
        content: {
          $schema: 'http://adaptivecards.io/schemas/adaptive-card.json',
          type: 'AdaptiveCard',
          version: '1.4',
          // Teams draws cards at a narrow fixed width by default, which
          // wraps every table cell; Full uses the whole chat column.
          msteams: { width: 'Full' },
          body: [
            {
              type: 'TextBlock',
              text: withEmoji(d.kpi.alerted > 0 ? '🚨' : '✅', msg.title),
              weight: 'Bolder',
              size: 'Medium',
              wrap: true,
            },
            {
              type: 'FactSet',
              facts: dailyKpiFacts(d).map((f) => ({
                ...f,
                title: withEmoji(KPI_EMOJI[f.title], f.title),
              })),
            },
            ...(d.rows.length > 0 ? [header, ...rows] : []),
            ...buttons,
            ...footer,
          ],
          actions: [
            {
              type: 'Action.OpenUrl',
              title: 'Open workspace',
              url: msg.modelUrl,
            },
          ],
        },
      },
    ],
  };
}

function renderDailyHtml(title: string, d: DailySummaryData): string {
  const th =
    'style="text-align:left;padding:4px 8px;border-bottom:1px solid #d4d4d8;font-size:12px"';
  const td =
    'style="padding:4px 8px;border-bottom:1px solid #f4f4f5;font-size:13px"';
  const kpis = dailyKpiFacts(d)
    .map(
      (f) =>
        `<td style="padding:6px 14px 6px 0"><div style="font-size:20px;font-weight:700">${escapeHtml(f.value)}</div><div style="font-size:12px;color:#52525b">${escapeHtml(f.title)}</div></td>`,
    )
    .join('');
  const cell = (c: DigestCell, i: number, now: DailyNow): string => {
    const text = escapeHtml(c.text);
    if (i === 3 && now && NOW_HEX[now]) {
      return `<td ${td}><span style="color:${NOW_HEX[now]};font-weight:600">${text}</span></td>`;
    }
    if (!c.band) return `<td ${td}>${text}</td>`;
    return `<td ${td}><span style="color:${BAND_HEX[c.band]};font-weight:600">${BAND_DOT[c.band]} ${text} ${BAND_LABEL[c.band]}</span></td>`;
  };
  const table =
    d.rows.length === 0
      ? ''
      : `<table style="border-collapse:collapse;margin:8px 0"><thead><tr>${DAILY_HEADERS.map((h) => `<th ${th}>${escapeHtml(h)}</th>`).join('')}<th ${th}></th></tr></thead><tbody>${d.rows
          .map(
            (r) =>
              `<tr>${dailyCells(r)
                .map((c, i) => cell(c, i, r.now))
                .join(
                  '',
                )}<td ${td}>${openButton({ modelId: r.modelId, model: r.model })}</td></tr>`,
          )
          .join('')}</tbody></table>`;
  const legend =
    d.rows.length === 0
      ? ''
      : `<p style="color:#52525b;font-size:12px">${legendLines(d)
          .map((l) => escapeHtml(l))
          .join('<br/>')}</p>`;
  return `<p><strong>${escapeHtml(title)}</strong></p><table style="border-collapse:collapse"><tr>${kpis}</tr></table>${table}${legend}<p style="color:#52525b;font-size:12px">${escapeHtml(dailyWindowLine(d))}</p>`;
}
