/**
 * The ONE place a notification's headline is worded — a plain sentence a
 * user understands without knowing the status vocabulary ("TS-101 is
 * critical", "TS-101 is back to normal"), plus an optional "what to do next"
 * hint for the events that need someone to act.
 *
 * Used by every producer (as the Teams / e-mail title) AND by the bell feed
 * at read time, so both layers say the same thing and events stored before
 * this wording existed are re-worded from their structured fields. Pure — no
 * I/O — so every case is table-testable.
 *
 * `fromStatus` / `toStatus` are the five-word vocabulary from
 * `notification-monitoring-status.ts` (normal/warning/alert/offline/frozen);
 * no second vocabulary is introduced here.
 */
export interface HeadlineInput {
  kind: string;
  modelName: string;
  fromStatus?: string | null;
  toStatus?: string | null;
  /** The version a promote / rollback / retrain is about, when known. */
  versionNumber?: number | null;
}

export interface Headline {
  headline: string;
  hint: string | null;
}

const HINT = {
  critical: 'Predictions may be unreliable — check the input tags.',
  warning: 'Keep an eye on it — it may escalate.',
  frozen: 'Check the PI tags are still updating.',
  preflight: 'Open the model to see why the deploy check failed.',
  retrainFailed: 'Open the model to see the error and retry.',
} as const;

export function notificationHeadline(input: HeadlineInput): Headline {
  const m = input.modelName;
  const from = input.fromStatus ?? null;
  const v = input.versionNumber ?? null;

  switch (input.kind) {
    // MODEL-HEALTH-V2. A silence ended while the problem is still there.
    case 'SHELVE_ENDED':
    case 'MAINTENANCE_ENDED': {
      const what =
        input.kind === 'SHELVE_ENDED' ? 'Shelve ended' : 'Maintenance ended';
      const still =
        input.toStatus === 'alert'
          ? 'still critical'
          : input.toStatus === 'frozen'
            ? 'an input is still frozen'
            : 'still needs attention';
      return { headline: `${m}: ${what}, ${still}`, hint: null };
    }
    case 'MONITORING_ALERT':
      return {
        headline:
          from === 'alert' ? `${m} is still critical` : `${m} is critical`,
        hint: HINT.critical,
      };
    case 'MONITORING_WARNING':
      if (from === 'alert') {
        return { headline: `${m} improved to warning`, hint: null };
      }
      return {
        headline:
          from === 'warning'
            ? `${m} still needs attention`
            : `${m} needs attention`,
        hint: HINT.warning,
      };
    case 'SENSOR_FROZEN':
      return {
        headline: `${m}: an input sensor stopped updating`,
        hint: HINT.frozen,
      };
    case 'MONITORING_RECOVERED':
      return { headline: `${m} is back to normal`, hint: null };
    case 'PREFLIGHT_FAILED':
      return { headline: `${m} couldn't start`, hint: HINT.preflight };
    case 'MODEL_STARTED':
      return { headline: `${m} is now running`, hint: null };
    case 'MODEL_STOPPED':
      return { headline: `${m} was stopped`, hint: null };
    case 'VERSION_PROMOTED':
      return {
        headline:
          v !== null ? `${m} now runs v${v}` : `${m}: new version promoted`,
        hint: null,
      };
    case 'ROLLED_BACK':
      return {
        headline: v !== null ? `${m} rolled back to v${v}` : `${m} rolled back`,
        hint: null,
      };
    case 'RETRAIN_SUCCEEDED':
      return {
        headline:
          v !== null
            ? `${m} retrained — v${v} ready to review`
            : `${m} retrained`,
        hint: null,
      };
    case 'RETRAIN_FAILED':
      return { headline: `${m} retraining failed`, hint: HINT.retrainFailed };
    default:
      // A kind added later still reads as something, never blank.
      return {
        headline: `${m}: ${input.kind.replace(/_/g, ' ').toLowerCase()}`,
        hint: null,
      };
  }
}

const KIND_FOR_STATUS: Record<string, string> = {
  alert: 'MONITORING_ALERT',
  warning: 'MONITORING_WARNING',
  frozen: 'SENSOR_FROZEN',
  normal: 'MONITORING_RECOVERED',
};

/** A digest's "changed this check" item, worded like the bell:
 *  "TS-101 is critical (was warning)". */
export function statusChangeSentence(
  modelName: string,
  from: string | null,
  to: string,
): string {
  const kind = KIND_FOR_STATUS[to];
  const sentence = kind
    ? notificationHeadline({ kind, modelName, fromStatus: from, toStatus: to })
        .headline
    : `${modelName} went ${to}`;
  return from && from !== to ? `${sentence} (was ${from})` : sentence;
}

/** Kinds whose version number is not stored on `NotificationEvent` — the
 *  feed keeps the producer's stored title for these rather than dropping
 *  the version from the sentence. */
export const VERSIONED_KINDS: ReadonlySet<string> = new Set([
  'VERSION_PROMOTED',
  'ROLLED_BACK',
  'RETRAIN_SUCCEEDED',
]);
