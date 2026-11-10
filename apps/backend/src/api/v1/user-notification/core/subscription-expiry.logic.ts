/** Pure rules for subscription-expiry notices — no Prisma, no clock reads, so
 *  every threshold edge is testable without a sweep. */

export const DAY_MS = 24 * 60 * 60 * 1000;

/** Days before `endDate` a notice is raised, smallest first. */
export const EXPIRY_THRESHOLDS_DAYS = [1, 7, 30] as const;
export type ExpiryThreshold = (typeof EXPIRY_THRESHOLDS_DAYS)[number];

export const SUBSCRIPTION_EXPIRING = 'SUBSCRIPTION_EXPIRING';
export const SUBSCRIPTION_EXPIRED = 'SUBSCRIPTION_EXPIRED';

/** The FREE plan never expires a user's access, so it is never swept. */
export const FREE_PLAN_NAME = 'FREE';

export type ExpirySeverity = 'INFO' | 'WARNING' | 'CRITICAL';

/** Stored on the notification; the email and the client both read it. A type
 *  alias (not an interface) so it is assignable to a Prisma JSON input. */
export type ExpiryPayload = {
  subscriptionId: string;
  planName: string;
  endDate: string;
  daysLeft: number;
};

/** Whole days remaining, rounded UP: 6.2 days left reads as 7, so a plan is
 *  never reported as having fewer days than it really has. `<= 0` = expired. */
export function daysLeftOf(endDate: Date, now: Date): number {
  return Math.ceil((endDate.getTime() - now.getTime()) / DAY_MS);
}

/** The smallest threshold that still covers `daysLeft`, or null when the plan
 *  is further out than the widest one. A plan bought with 5 days left lands
 *  in the 7-day band and never receives the 30-day notice. */
export function thresholdFor(daysLeft: number): ExpiryThreshold | null {
  for (const threshold of EXPIRY_THRESHOLDS_DAYS) {
    if (daysLeft <= threshold) return threshold;
  }
  return null;
}

export function severityFor(threshold: ExpiryThreshold): ExpirySeverity {
  return threshold > 7 ? 'INFO' : 'WARNING';
}

/** One key per subscription per threshold: the unique index on it is what
 *  makes the sweep idempotent, even with several instances running it. */
export function dedupeKeyFor(
  subscriptionId: string,
  threshold: ExpiryThreshold | 'EXPIRED',
): string {
  return threshold === 'EXPIRED'
    ? `sub:${subscriptionId}:EXPIRED`
    : `sub:${subscriptionId}:T-${threshold}`;
}
