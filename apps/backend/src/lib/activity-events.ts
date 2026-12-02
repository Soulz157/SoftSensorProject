/**
 * The bell's platform activity: the catalogue, and the one place its words
 * and links are made. Model health is deliberately absent — it lives on the
 * Overview, the sidebar and each model's Monitoring tab.
 *
 * Wording happens at READ time from the stored structured payload (like
 * `notification-headline.ts`), so an event written today reads the same way
 * after a wording change.
 */

export const ACTIVITY = {
  // ── For one user (ACCOUNT) ──────────────────────────────────────────
  /** An admin put this user on a plan. */
  PLAN_ASSIGNED: 'PLAN_ASSIGNED',
  ADDED_TO_WORKSPACE: 'ADDED_TO_WORKSPACE',
  WORKSPACE_ROLE_CHANGED: 'WORKSPACE_ROLE_CHANGED',
  REMOVED_FROM_WORKSPACE: 'REMOVED_FROM_WORKSPACE',
  // ── For a workspace's members (WORKSPACE) ───────────────────────────
  WORKSPACE_UPDATED: 'WORKSPACE_UPDATED',
  /** Also written for admins. */
  WORKSPACE_DELETED: 'WORKSPACE_DELETED',
  /** Managers only. */
  MEMBER_JOINED: 'MEMBER_JOINED',
  /** Managers only. */
  MEMBER_REMOVED: 'MEMBER_REMOVED',
  /** Managers only: a member left on their own. */
  MEMBER_LEFT: 'MEMBER_LEFT',
  DATA_SOURCE_SHARED: 'DATA_SOURCE_SHARED',
  DATA_SOURCE_UNSHARED: 'DATA_SOURCE_UNSHARED',
  /** The 08:00 summary of the workspace's models. Written only when at
   *  least one model alerted; the snapshot itself is `DailySummarySnapshot`. */
  DAILY_SUMMARY: 'DAILY_SUMMARY',
  /** Managers, and admins. */
  WORKSPACE_AT_LIMIT: 'WORKSPACE_AT_LIMIT',
  // ── For admins (ADMIN) ──────────────────────────────────────────────
  USER_REGISTERED: 'USER_REGISTERED',
  WORKSPACE_CREATED: 'WORKSPACE_CREATED',
  USER_PLAN_EXPIRING: 'USER_PLAN_EXPIRING',
  USER_PLAN_EXPIRED: 'USER_PLAN_EXPIRED',
} as const;

export type ActivityKind = (typeof ACTIVITY)[keyof typeof ACTIVITY];
export type ActivityAudience = 'ACCOUNT' | 'WORKSPACE' | 'ADMIN';

/** Names and numbers only — never an e-mail address: this is a sink too. */
export interface ActivityPayload {
  workspaceName?: string;
  /** Who did it. */
  actorName?: string;
  /** Who it was done to (a member, a new user, a user whose plan ends). */
  targetName?: string;
  role?: string;
  planName?: string;
  daysLeft?: number;
  sourceName?: string;
  limitKind?: 'models' | 'members';
  limit?: number;
  /** WORKSPACE_UPDATED: which settings changed. */
  changed?: string[];
  /** DAILY_SUMMARY: the plant-local day (YYYY-MM-DD) and the headline
   *  numbers — the full table is the snapshot's. */
  localDate?: string;
  watched?: number;
  alerted?: number;
  stillOpen?: number;
  /** DAILY_SUMMARY: sent by hand from the page, not by the 08:00 sweep. */
  test?: boolean;
}

/** One event as written. */
export interface ActivityInput {
  kind: ActivityKind;
  audience: ActivityAudience;
  userId?: string | null;
  workspaceId?: string | null;
  managersOnly?: boolean;
  actorId?: string | null;
  /** Besides the actor (always hidden from their own action): users this
   *  row must not reach, e.g. the subject of an ACCOUNT copy. */
  hiddenFrom?: string[];
  payload: ActivityPayload;
  dedupeKey?: string | null;
}

/** "Ada Lovelace", or a fallback that never shows an empty name. */
export function personName(
  person: { firstName?: string | null; lastName?: string | null } | null,
  fallback = 'Someone',
): string {
  const name = [person?.firstName, person?.lastName]
    .filter(Boolean)
    .join(' ')
    .trim();
  return name || fallback;
}

const ROLE_WORD: Record<string, string> = {
  OWNER: 'Owner',
  STAFF: 'Staff',
  VIEWER: 'Viewer',
};

function roleWord(role: string | undefined): string {
  return (role && ROLE_WORD[role]) ?? role ?? 'a member';
}

/** A quoted name, or a plain phrase when the name is missing. */
function named(name: string | undefined, fallback: string): string {
  return name ? `“${name}”` : fallback;
}

/** The bell row's one line, worded from the stored fields. */
export function activityHeadline(kind: string, p: ActivityPayload): string {
  const ws = named(p.workspaceName, 'a workspace');
  const actor = p.actorName ?? 'Someone';
  const source = named(p.sourceName, 'a data source');
  const target = p.targetName;
  switch (kind) {
    case ACTIVITY.PLAN_ASSIGNED:
      return p.planName
        ? `Your plan is now ${p.planName}`
        : 'Your plan was changed';
    case ACTIVITY.ADDED_TO_WORKSPACE:
      return `${actor} added you to ${ws} as ${roleWord(p.role)}`;
    case ACTIVITY.WORKSPACE_ROLE_CHANGED:
      return `Your role in ${ws} is now ${roleWord(p.role)}`;
    case ACTIVITY.REMOVED_FROM_WORKSPACE:
      return `You were removed from ${ws}`;
    case ACTIVITY.WORKSPACE_UPDATED:
      return p.changed && p.changed.length > 0
        ? `${actor} changed the ${p.changed.join(', ')} of ${ws}`
        : `${actor} updated ${ws}`;
    case ACTIVITY.WORKSPACE_DELETED:
      return `${actor} deleted the workspace ${ws}`;
    case ACTIVITY.MEMBER_JOINED:
      return `${target ?? 'A new member'} joined ${ws}`;
    case ACTIVITY.MEMBER_REMOVED:
      return `${target ?? 'A member'} was removed from ${ws}`;
    case ACTIVITY.MEMBER_LEFT:
      return `${target ?? 'A member'} left ${ws}`;
    case ACTIVITY.DATA_SOURCE_SHARED:
      return `${actor} shared the data source ${source} with ${ws}`;
    case ACTIVITY.DATA_SOURCE_UNSHARED:
      return `The data source ${source} is no longer in ${ws}`;
    case ACTIVITY.DAILY_SUMMARY: {
      const alerted = p.alerted ?? 0;
      const of = p.watched !== undefined ? ` of ${p.watched}` : '';
      const open =
        p.stillOpen && p.stillOpen > 0 ? `, ${p.stillOpen} still open` : '';
      return `${p.test ? 'Test · ' : ''}Daily summary · ${p.workspaceName ?? 'a workspace'}: ${alerted}${of} models alerted${open}`;
    }
    case ACTIVITY.WORKSPACE_AT_LIMIT: {
      const what = p.limitKind === 'members' ? 'member' : 'model';
      const cap = p.limit !== undefined ? ` (${p.limit})` : '';
      return `${ws} has reached its ${what} limit${cap}`;
    }
    case ACTIVITY.USER_REGISTERED:
      return `${target ?? 'A new user'} signed up`;
    case ACTIVITY.WORKSPACE_CREATED:
      return `${actor} created the workspace ${ws}`;
    case ACTIVITY.USER_PLAN_EXPIRING: {
      const d = p.daysLeft ?? 0;
      const plan = p.planName ? `${p.planName} plan` : 'plan';
      return `${target ?? 'A user'}’s ${plan} ends in ${d} day${d === 1 ? '' : 's'}`;
    }
    case ACTIVITY.USER_PLAN_EXPIRED: {
      const plan = p.planName ? `${p.planName} plan` : 'plan';
      return `${target ?? 'A user'}’s ${plan} has expired`;
    }
    default:
      // A kind this build does not know still reads as something.
      return kind;
  }
}

/** Where the row goes, or null when there is nowhere useful (a workspace
 *  the reader can no longer open). */
export function activityHref(
  kind: string,
  audience: ActivityAudience,
  workspaceId: string | null,
  payload: ActivityPayload = {},
): string | null {
  switch (kind) {
    case ACTIVITY.DAILY_SUMMARY:
      return workspaceId
        ? `/workspaces/${workspaceId}/alerts?tab=summary&period=day${
            payload.localDate ? `&anchor=${payload.localDate}` : ''
          }`
        : null;
    case ACTIVITY.PLAN_ASSIGNED:
      return '/settings?tab=plans';
    case ACTIVITY.REMOVED_FROM_WORKSPACE:
      return null;
    case ACTIVITY.USER_PLAN_EXPIRING:
    case ACTIVITY.USER_PLAN_EXPIRED:
    case ACTIVITY.USER_REGISTERED:
      return '/admin/users';
    case ACTIVITY.WORKSPACE_DELETED:
      return audience === 'ADMIN' && workspaceId
        ? `/admin/workspaces/${workspaceId}`
        : null;
    case ACTIVITY.WORKSPACE_CREATED:
      return workspaceId ? `/admin/workspaces/${workspaceId}` : null;
    case ACTIVITY.DATA_SOURCE_SHARED:
    case ACTIVITY.DATA_SOURCE_UNSHARED:
      return '/data-sources';
    case ACTIVITY.ADDED_TO_WORKSPACE:
      return workspaceId ? `/plants/${workspaceId}` : null;
    case ACTIVITY.WORKSPACE_AT_LIMIT:
      if (!workspaceId) return null;
      return audience === 'ADMIN'
        ? `/admin/workspaces/${workspaceId}`
        : `/workspaces/${workspaceId}/settings`;
    case ACTIVITY.WORKSPACE_ROLE_CHANGED:
    case ACTIVITY.WORKSPACE_UPDATED:
    case ACTIVITY.MEMBER_JOINED:
    case ACTIVITY.MEMBER_REMOVED:
    case ACTIVITY.MEMBER_LEFT:
      return workspaceId ? `/workspaces/${workspaceId}/settings` : null;
    default:
      return null;
  }
}

/** The bell's model events: lifecycle only. Health (critical, warning,
 *  frozen, recovered, shelve ended) stays off the bell. */
export const BELL_MODEL_KINDS = [
  'PREFLIGHT_FAILED',
  'MODEL_STARTED',
  'MODEL_STOPPED',
  'VERSION_PROMOTED',
  'ROLLED_BACK',
  'RETRAIN_SUCCEEDED',
  'RETRAIN_FAILED',
];

/** Settings names for WORKSPACE_UPDATED, from the fields that changed. */
export function changedWorkspaceFields(input: {
  name?: unknown;
  color?: unknown;
  icon?: unknown;
  description?: unknown;
}): string[] {
  const out: string[] = [];
  if (input.name !== undefined) out.push('name');
  if (input.description !== undefined) out.push('description');
  if (input.icon !== undefined || input.color !== undefined) out.push('icon');
  return out;
}
