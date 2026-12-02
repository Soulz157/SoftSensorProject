import type { DataSourceHealth } from './data-source-health';

/**
 * When a data source's channels hear about it. Pure; the service around it
 * only gathers the inputs and does the I/O.
 *
 * DOWN is sent once per episode, RECOVERED once when the episode ends, and
 * only after the background probe (the check that runs every
 * `DATA_SOURCE_PROBE_INTERVAL_MS`) has seen the source connect again.
 */

export const DATA_SOURCE_DOWN = 'DATA_SOURCE_DOWN';
export const DATA_SOURCE_RECOVERED = 'DATA_SOURCE_RECOVERED';

/** Background probes that must fail in a row before "Connection failed" is
 *  worth a message — one blip on the plant network is not. */
export const MIN_FAILED_PROBES = 2;

/** What the probe remembers about a source between runs. */
export interface FailureState {
  failStreak: number;
  firstFailedAt: Date | null;
}

export const NO_FAILURES: FailureState = {
  failStreak: 0,
  firstFailedAt: null,
};

/**
 * The failure run after one probe result.
 *  - success (from anyone): the run ends.
 *  - failure from the BACKGROUND probe: the run grows.
 *  - failure from a user's own Test Connection: unchanged. Two clicks on a
 *    dead source must not reach "2 in a row" within seconds.
 */
export function nextFailureState(
  prev: FailureState,
  probe: { ok: boolean; background: boolean; at: Date },
): FailureState {
  if (probe.ok) return NO_FAILURES;
  if (!probe.background) return prev;
  return {
    failStreak: prev.failStreak + 1,
    firstFailedAt: prev.firstFailedAt ?? probe.at,
  };
}

export type DataSourceNotice = 'DOWN' | 'RECOVERED';

/** A source nothing runs on any more owes nobody a "back online": its run of
 *  failures and its "told it was down" are cleared without a message. */
export function needsQuietReset(
  health: DataSourceHealth,
  state: FailureState & { notifiedDown: boolean },
): boolean {
  return (
    health === 'NOT_MONITORED' &&
    (state.notifiedDown || state.failStreak > 0 || state.firstFailedAt !== null)
  );
}

export function decideDataSourceNotice(input: {
  health: DataSourceHealth;
  state: FailureState & { notifiedDown: boolean };
  /** When the newest probe ran. */
  checkedAt: Date | null;
  /** Failures must span at least this long, so a restart that probes twice
   *  in a minute still means "about two intervals", not "two seconds". */
  minSpanMs: number;
}): DataSourceNotice | null {
  const { health, state, checkedAt, minSpanMs } = input;
  const problem = health === 'CONNECTION_FAILED' || health === 'FETCH_FAILED';

  if (!problem) {
    // Only a source seen connecting again has recovered. UNKNOWN (never
    // checked) says nothing either way.
    return state.notifiedDown && health === 'CONNECTED' ? 'RECOVERED' : null;
  }
  if (state.notifiedDown) return null;

  // Connects, but deployed models failed three windows in a row: already a
  // sustained condition, no second confirmation needed.
  if (health === 'FETCH_FAILED') return 'DOWN';

  const spanned =
    state.firstFailedAt !== null &&
    checkedAt !== null &&
    checkedAt.getTime() - state.firstFailedAt.getTime() >= minSpanMs;
  return state.failStreak >= MIN_FAILED_PROBES && spanned ? 'DOWN' : null;
}

/** Delivery keys for one episode. Down and back-online share the anchor, so
 *  both are fixed for the episode and a replay is a no-op. */
export function dataSourceEventKey(
  sourceId: string,
  notice: DataSourceNotice,
  episodeAt: Date,
): string {
  return `datasource:${sourceId}:${notice === 'DOWN' ? 'down' : 'up'}:${episodeAt.toISOString()}`;
}
