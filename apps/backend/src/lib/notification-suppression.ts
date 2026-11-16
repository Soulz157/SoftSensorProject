import { playbookFor, type HealthCategory } from '@/lib/notification-playbook';

/**
 * MODEL-HEALTH-V2. Whether a notification about a model goes out to Teams /
 * e-mail, given how the team is already handling it. Pure — the caller
 * loads the active acknowledgement, shelve and plant maintenance window.
 *
 * - Plant maintenance: nothing is sent (the event is still recorded).
 * - Shelved: nothing in the shelved scope is sent, recovery included.
 * - Acknowledged (rule B): a repeat at the same or a better level stays
 *   quiet; a worse level, a new kind of problem, and the recovery are sent.
 * - Otherwise: sent as before.
 */

export const SHELVE_DURATIONS = {
  '4h': 4 * 3_600_000,
  '12h': 12 * 3_600_000,
  '24h': 24 * 3_600_000,
  '3d': 3 * 86_400_000,
  '7d': 7 * 86_400_000,
} as const;
export type ShelveDuration = keyof typeof SHELVE_DURATIONS;
export const SHELVE_DURATION_KEYS = Object.keys(SHELVE_DURATIONS) as [
  ShelveDuration,
  ...ShelveDuration[],
];

export type ShelveScope = 'CATEGORY' | 'ALL';

export interface ActiveAck {
  severity: string;
  reason: string | null;
}

export interface ActiveShelve {
  scope: string;
  category: string | null;
  endsAt: Date;
}

export interface ActiveMaintenance {
  endsAt: Date;
}

export interface Handling {
  ack: ActiveAck | null;
  shelve: ActiveShelve | null;
  maintenance: ActiveMaintenance | null;
}

export interface OutgoingEvent {
  kind: string;
  severity: string;
  reason: string | null;
  toStatus: string | null;
}

export type DeliveryDecision =
  | {
      deliver: true;
      why: 'no-handling' | 'worse' | 'new-problem' | 'recovered';
    }
  | { deliver: false; why: 'maintenance' | 'shelved' | 'acknowledged' };

const RANK: Record<string, number> = { INFO: 0, WARNING: 1, CRITICAL: 2 };

function categoryOf(e: {
  kind: string;
  reason: string | null;
  toStatus?: string | null;
}): HealthCategory {
  return playbookFor({
    kind: e.kind,
    reason: e.reason,
    toStatus: e.toStatus ?? null,
  }).category;
}

/** What the problem is about, from the event and its reason — never from
 *  the deploy-aware status word, which reads "offline" for a stopped model
 *  whatever its last reason was. */
function problemCategory(e: { kind: string; reason: string | null }) {
  return categoryOf({ kind: e.kind, reason: e.reason });
}

/** The problem category a stored shelve / ack reason belongs to. */
export function categoryOfReason(reason: string | null): HealthCategory | null {
  return reason ? categoryOf({ kind: 'MONITORING_ALERT', reason }) : null;
}

function shelveCovers(s: ActiveShelve, e: OutgoingEvent): boolean {
  if (s.scope === 'ALL') return true;
  // A recovery closes whatever the shelve was about; it is recorded only.
  if (e.toStatus === 'normal') return true;
  return s.category !== null && problemCategory(e) === s.category;
}

export function decideDelivery(
  h: Handling,
  e: OutgoingEvent,
): DeliveryDecision {
  if (h.maintenance) return { deliver: false, why: 'maintenance' };
  if (h.shelve && shelveCovers(h.shelve, e)) {
    return { deliver: false, why: 'shelved' };
  }
  if (!h.ack) return { deliver: true, why: 'no-handling' };
  if (e.toStatus === 'normal') return { deliver: true, why: 'recovered' };
  if ((RANK[e.severity] ?? 0) > (RANK[h.ack.severity] ?? 0)) {
    return { deliver: true, why: 'worse' };
  }
  const ackCategory = categoryOfReason(h.ack.reason);
  if (e.reason && ackCategory !== null && problemCategory(e) !== ackCategory) {
    return { deliver: true, why: 'new-problem' };
  }
  return { deliver: false, why: 'acknowledged' };
}

/** The end time of a shelve started `now`, or null for an unknown choice. */
export function shelveEndsAt(now: Date, duration: string): Date | null {
  const ms = (SHELVE_DURATIONS as Record<string, number>)[duration];
  return ms === undefined ? null : new Date(now.getTime() + ms);
}

/** Planned maintenance is bounded too: starts within 30 days, lasts at most
 *  30 days. */
export const MAX_MAINTENANCE_MS = 30 * 86_400_000;
