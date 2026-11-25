import type {
  PrismaEnums,
  PrismaService,
  PrismaTypes,
} from '@softsensor/prisma';
import { personName } from './activity-events';

/**
 * The workspace Activity log: who did what in a workspace, kept as evidence
 * (an audit trail), not as a notification. Unlike the bell (`activity.ts`,
 * best-effort, dismissible, ages out in 90 days) a log row is written IN THE
 * SAME TRANSACTION as the action it records — so a successful action always
 * has its row and a failed one never does — cannot be removed by a user, and
 * is kept for `WORKSPACE_LOG_RETENTION_DAYS` (default 1 year).
 *
 * Only what a PERSON did. Background work (the 08:00 sweep, health probes,
 * scheduled windows) is not "who did what" and is never logged here.
 *
 * Wording is made at READ time from the stored structured `details`
 * (`workspaceLogSentence`), like the bell's, so a row reads the same after a
 * wording change. Names are SNAPSHOTTED into `details` when the row is
 * written: a deleted dataset or a renamed model still reads. Never an e-mail
 * address, a URL or a credential.
 */

/** What the log filters by (the page's category chips). */
export const LOG_CATEGORIES = [
  'MEMBERS',
  'SETTINGS',
  'DATA',
  'MODELS',
  'CANVAS',
  'ALERTS',
] as const;
export type LogCategory = (typeof LOG_CATEGORIES)[number];

export const LOG_CATEGORY_LABEL: Record<LogCategory, string> = {
  MEMBERS: 'Members',
  SETTINGS: 'Settings',
  DATA: 'Data',
  MODELS: 'Models',
  CANVAS: 'Canvas',
  ALERTS: 'Alerts',
};

/** Every action, with the category it files under. One table: a new action
 *  that is missing here is a type error, never an unfiltered orphan. */
export const ACTION_CATEGORY: Record<PrismaEnums.WorkspaceAction, LogCategory> =
  {
    CREATED: 'SETTINGS',
    UPDATED: 'SETTINGS',
    DELETED: 'SETTINGS',
    CHANNEL_CREATED: 'SETTINGS',
    CHANNEL_UPDATED: 'SETTINGS',
    CHANNEL_DELETED: 'SETTINGS',
    MEMBER_INVITED: 'MEMBERS',
    MEMBER_ROLE_CHANGED: 'MEMBERS',
    MEMBER_REMOVED: 'MEMBERS',
    MEMBER_LEFT: 'MEMBERS',
    MEMBER_MOVED: 'MEMBERS',
    PLANT_CREATED: 'CANVAS',
    PLANT_UPDATED: 'CANVAS',
    PLANT_DELETED: 'CANVAS',
    NODE_ADDED: 'CANVAS',
    NODE_UPDATED: 'CANVAS',
    NODE_REMOVED: 'CANVAS',
    DATASET_CREATED: 'DATA',
    DATASET_UPDATED: 'DATA',
    DATASET_DELETED: 'DATA',
    DATA_SOURCE_SHARED: 'DATA',
    DATA_SOURCE_UNSHARED: 'DATA',
    MODEL_ADDED: 'MODELS',
    MODEL_UPDATED: 'MODELS',
    MODEL_REMOVED: 'MODELS',
    MODEL_STARTED: 'MODELS',
    MODEL_STOPPED: 'MODELS',
    VERSION_PROMOTED: 'MODELS',
    VERSION_ROLLED_BACK: 'MODELS',
    VERSION_RENAMED: 'MODELS',
    VERSION_REMOVED: 'MODELS',
    RETRAIN_TRIGGERED: 'MODELS',
    RETRAIN_CANCELLED: 'MODELS',
    BACKFILL_RUN: 'MODELS',
    ALERT_ACKNOWLEDGED: 'ALERTS',
    ALERT_SHELVED: 'ALERTS',
    ALERT_UNSHELVED: 'ALERTS',
    ALERT_NOTE_ADDED: 'ALERTS',
    MODEL_IMPORT_UPLOADED: 'MODELS',
    MODEL_IMPORT_APPROVED: 'MODELS',
    MODEL_IMPORT_REVOKED: 'MODELS',
  };

export type LogAction = PrismaEnums.WorkspaceAction;

export const actionsForCategory = (category: LogCategory): LogAction[] =>
  (Object.keys(ACTION_CATEGORY) as LogAction[]).filter(
    (a) => ACTION_CATEGORY[a] === category,
  );

export const isLogCategory = (v: unknown): v is LogCategory =>
  typeof v === 'string' && (LOG_CATEGORIES as readonly string[]).includes(v);

/** One field that changed, before → after, as readable text. */
export interface LogChange {
  field: string;
  from?: string | null;
  to?: string | null;
}

/** Structured, names only. Every field optional: a row says what it has. */
export interface LogDetails {
  /** The thing acted on: a dataset, model, plant, node, source, channel. */
  subject?: string;
  /** The person acted on (a member). */
  target?: string;
  /** Before / after, for a role, a version, a status. */
  from?: string | null;
  to?: string | null;
  changed?: LogChange[];
  /** A model version number. */
  version?: number;
  /** Free words that belong on the row: a note's text is NOT stored, only
   *  that one was written; a shelve's "until …" is. */
  detail?: string;
}

export interface LogEntryInput {
  workspaceId: string;
  /** The person who did it. */
  userId: string;
  action: LogAction;
  details?: LogDetails;
}

type LogWriter = Pick<PrismaService, 'workspaceLog'>;

/**
 * The write, as a Prisma promise: drop it in `prisma.$transaction([write,
 * logEntry(...)])`, or `await` it on an interactive `tx`. NOT best-effort on
 * purpose — it must fail the transaction rather than leave an action with no
 * trace.
 */
export function logEntry(db: LogWriter, entry: LogEntryInput) {
  return db.workspaceLog.create({
    data: {
      workspaceId: entry.workspaceId,
      userId: entry.userId,
      action: entry.action,
      details: (entry.details ?? {}) as PrismaTypes.InputJsonValue,
    },
  });
}

/** Role words as people say them. */
const ROLE_WORD: Record<string, string> = {
  OWNER: 'Owner',
  STAFF: 'Staff',
  VIEWER: 'Viewer',
};
export const roleWord = (role: string | null | undefined): string =>
  (role && ROLE_WORD[role]) ?? role ?? 'a member';

const q = (name: string | undefined, fallback: string) =>
  name ? `“${name}”` : fallback;

/** `details` as stored, or {} when it is the legacy free-text a few old rows
 *  carry ("Workspace updated by …"). */
export function readDetails(value: unknown): LogDetails {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value
    : {};
}

/** What changed, as a phrase: "name from “A” to “B”", or just "name, icon". */
function changedPhrase(changes: LogChange[] | undefined): string | null {
  if (!changes || changes.length === 0) return null;
  const one = changes[0];
  if (changes.length === 1 && one && one.from != null && one.to != null) {
    return `the ${one.field} from “${one.from}” to “${one.to}”`;
  }
  return `the ${changes.map((c) => c.field).join(', ')}`;
}

/**
 * One readable line: "Ada changed Bob's role from Viewer to Staff". `actor`
 * is already a display name. A row from an older build — a bare string, or a
 * node delete logged as a workspace DELETED — still reads as something true.
 */
export function workspaceLogSentence(
  action: string,
  actor: string,
  raw: unknown,
): string {
  const d = readDetails(raw);
  const s = q(d.subject, 'an item');
  const target = d.target ?? 'a member';
  switch (action) {
    case 'CREATED':
      return `${actor} created the workspace`;
    case 'UPDATED': {
      const ch = changedPhrase(d.changed);
      return ch
        ? `${actor} changed ${ch}`
        : `${actor} updated the workspace settings`;
    }
    case 'DELETED':
      // Older node deletes were logged under this action (details {nodeId}).
      return (raw as { nodeId?: unknown } | null)?.nodeId
        ? `${actor} removed an item from the canvas`
        : `${actor} deleted the workspace`;
    case 'MEMBER_INVITED':
      return `${actor} invited ${target} as ${roleWord(d.to)}`;
    case 'MEMBER_ROLE_CHANGED':
      // Same role, different grants (the Manage access dialog also sets a
      // Viewer's feature grants or a Staff's member-management grants).
      return d.from && d.from === d.to
        ? `${actor} changed ${target}’s access as ${roleWord(d.to)}`
        : `${actor} changed ${target}’s role from ${roleWord(d.from)} to ${roleWord(d.to)}`;
    case 'MEMBER_REMOVED':
      return `${actor} removed ${target} from the workspace`;
    case 'MEMBER_LEFT':
      return `${actor} left the workspace`;
    case 'MEMBER_MOVED':
      return d.from && d.to
        ? `${actor} moved ${target} from ${q(d.from, 'a workspace')} to ${q(d.to, 'another workspace')}`
        : `${actor} moved ${target} to another workspace`;
    case 'PLANT_CREATED':
      return `${actor} created the plant ${q(d.subject, 'a plant')}`;
    case 'PLANT_UPDATED':
      return `${actor} updated the plant ${q(d.subject, 'a plant')}`;
    case 'PLANT_DELETED':
      return `${actor} deleted the plant ${q(d.subject, 'a plant')}`;
    case 'NODE_ADDED':
      return `${actor} added ${s} to the canvas`;
    case 'NODE_UPDATED':
      return `${actor} updated ${s} on the canvas`;
    case 'NODE_REMOVED':
      return `${actor} removed ${s} from the canvas`;
    case 'DATASET_CREATED':
      return `${actor} created the dataset ${q(d.subject, 'a dataset')}${d.version ? ` (version ${d.version})` : ''}`;
    case 'DATASET_UPDATED':
      return `${actor} updated the dataset ${q(d.subject, 'a dataset')}${d.version ? ` (new version ${d.version})` : ''}`;
    case 'DATASET_DELETED':
      return `${actor} deleted the dataset ${q(d.subject, 'a dataset')}`;
    case 'DATA_SOURCE_SHARED':
      return `${actor} shared the data source ${q(d.subject, 'a data source')} with the workspace`;
    case 'DATA_SOURCE_UNSHARED':
      return `${actor} removed the data source ${q(d.subject, 'a data source')} from the workspace`;
    case 'MODEL_ADDED':
      return `${actor} saved the model ${q(d.subject, 'a model')}`;
    case 'MODEL_UPDATED':
      return `${actor} updated the model ${q(d.subject, 'a model')}`;
    case 'MODEL_REMOVED':
      return `${actor} deleted the model ${q(d.subject, 'a model')}`;
    case 'MODEL_STARTED':
      return `${actor} started ${q(d.subject, 'a model')}`;
    case 'MODEL_STOPPED':
      return `${actor} stopped ${q(d.subject, 'a model')}`;
    case 'VERSION_PROMOTED':
      return `${actor} promoted version ${d.version ?? '?'} of ${q(d.subject, 'a model')} to production`;
    case 'VERSION_ROLLED_BACK':
      return `${actor} rolled ${q(d.subject, 'a model')} back to version ${d.version ?? '?'}`;
    case 'VERSION_RENAMED':
      return `${actor} renamed version ${d.version ?? '?'} of ${q(d.subject, 'a model')}${d.to ? ` to “${d.to}”` : ''}`;
    case 'VERSION_REMOVED':
      return `${actor} removed version ${d.version ?? '?'} of ${q(d.subject, 'a model')}`;
    case 'RETRAIN_TRIGGERED':
      return `${actor} started a retrain of ${q(d.subject, 'a model')}`;
    case 'RETRAIN_CANCELLED':
      return `${actor} cancelled the retrain of ${q(d.subject, 'a model')}`;
    case 'BACKFILL_RUN':
      return `${actor} ran a backfill for ${q(d.subject, 'a model')}`;
    case 'ALERT_ACKNOWLEDGED':
      return `${actor} acknowledged the alert on ${q(d.subject, 'a model')}`;
    case 'ALERT_SHELVED':
      return `${actor} shelved alerts for ${q(d.subject, 'a model')}${d.detail ? ` ${d.detail}` : ''}`;
    case 'ALERT_UNSHELVED':
      return `${actor} brought back alerts for ${q(d.subject, 'a model')}`;
    case 'ALERT_NOTE_ADDED':
      return `${actor} added a note on ${q(d.subject, 'a model')}`;
    case 'MODEL_IMPORT_UPLOADED':
      return `${actor} uploaded the model file ${q(d.subject, 'a model file')}`;
    case 'MODEL_IMPORT_APPROVED':
      return `${actor} approved the model file ${q(d.subject, 'a model file')} to run`;
    case 'MODEL_IMPORT_REVOKED':
      return `${actor} withdrew the approval of the model file ${q(d.subject, 'a model file')}`;
    case 'CHANNEL_CREATED':
      return `${actor} added the notification channel ${q(d.subject, 'a channel')}`;
    case 'CHANNEL_UPDATED':
      return `${actor} updated the notification channel ${q(d.subject, 'a channel')}`;
    case 'CHANNEL_DELETED':
      return `${actor} removed the notification channel ${q(d.subject, 'a channel')}`;
    default:
      // An action this build does not know still reads as something.
      return `${actor} did something (${action})`;
  }
}

/** The actor's display name; "Someone" for a deleted or unnamed user. */
export const actorName = (
  user: { firstName?: string | null; lastName?: string | null } | null,
): string => personName(user);

const clip = (v: string | null | undefined): string | null => {
  if (v == null) return null;
  return v.length > 80 ? `${v.slice(0, 77)}…` : v;
};

/**
 * What a settings update actually changed, before → after — only fields that
 * differ, so a save that changed nothing logs nothing. Long text is clipped:
 * the log is a trail, not a copy of the content.
 */
export function workspaceSettingChanges(
  before: {
    name: string;
    color: string;
    icon: string;
    description: string | null;
  },
  next: {
    name?: string;
    color?: string;
    icon?: string;
    description?: string | null;
  },
): LogChange[] {
  const out: LogChange[] = [];
  const add = (
    field: string,
    from: string | null | undefined,
    to: string | null | undefined,
  ) => {
    if (to === undefined || (from ?? null) === (to ?? null)) return;
    out.push({ field, from: clip(from), to: clip(to) });
  };
  add('name', before.name, next.name);
  add('description', before.description, next.description);
  add('icon', before.icon, next.icon);
  add('color', before.color, next.color);
  return out;
}
