/**
 * Data source health for the Overview map: can SoftSensor reach this source,
 * and is data actually coming out of it?
 *
 * Two pieces of evidence, both already produced elsewhere:
 *  - the connection probe (DataSourceHealthService, or a user's own Test
 *    Connection), stored on `DataSource.probeStatus`;
 *  - the inference windows of deployed models that read from the source. A
 *    model whose last `FETCH_FAILURE_STREAK` terminal windows all FAILED is
 *    the same evidence `classifyModelHealth` calls SOURCE_UNREACHABLE, with
 *    the same bar, so the model page and the map never disagree.
 *
 * Precedence: a failed probe wins (nothing downstream can work); then a
 * failing fetch (it connects but no data comes out); then a passing probe.
 * A source nobody has checked yet is UNKNOWN, never CONNECTED.
 */

export type DataSourceHealth =
  | 'CONNECTED'
  | 'CONNECTION_FAILED'
  | 'FETCH_FAILED'
  | 'UNKNOWN'
  /** No running model reads from it, so nothing is watching it. */
  | 'NOT_MONITORED';

/** Same bar as `classifyModelHealth`'s SOURCE_UNREACHABLE. */
export const FETCH_FAILURE_STREAK = 3;

/**
 * The scheduler's `failureReason` prefix for a failed FETCH step
 * (resolveSource + materialize). Prep failures (descriptor, feature recipe)
 * carry a different prefix and never count against the source.
 */
export const FETCH_FAILURE_REASON_PREFIX = 'Materialize failed:';

/**
 * Source types the connector can test. `csv` is a file: nothing to reach.
 * `api` (REST) is left out until apps/python has a `/rest/test` route —
 * probing it today would 404 and paint every REST workspace purple.
 */
export const PROBED_SOURCE_TYPES = ['aveva', 'sql'] as const;

export function isProbedSourceType(type: string): boolean {
  return (PROBED_SOURCE_TYPES as readonly string[]).includes(type);
}

export interface TerminalWindow {
  status: string;
  failureReason: string | null;
  /** Set once materialize wrote a frame — then the fetch itself worked. */
  inputKey: string | null;
}

/** A FAILED window whose fetch step is what failed. */
export function isFetchFailure(w: TerminalWindow): boolean {
  return (
    w.status === 'FAILED' &&
    w.inputKey === null &&
    (w.failureReason ?? '').startsWith(FETCH_FAILURE_REASON_PREFIX)
  );
}

/**
 * True when the newest terminal windows (newest first) open with a run of at
 * least `FETCH_FAILURE_STREAK` fetch failures. Anything else breaks the run:
 * SKIPPED is a quiet plant, and a FAILED window that failed for another
 * reason (prep, scoring) is not the source's fault.
 */
export function isFetchFailing(
  windowsNewestFirst: readonly TerminalWindow[],
): boolean {
  let run = 0;
  for (const w of windowsNewestFirst) {
    if (!isFetchFailure(w)) break;
    run += 1;
    if (run >= FETCH_FAILURE_STREAK) return true;
  }
  return false;
}

/** A check older than this many probe intervals no longer says anything: the
 *  probe stopped (backend down, probe disabled) or the source only just
 *  started being monitored. It reads as "not checked", never as the old answer. */
export const PROBE_FRESH_INTERVALS = 3;

export function freshProbeStatus(
  probeStatus: 'CONNECTED' | 'FAILED' | null,
  checkedAt: Date | null,
  now: Date,
  intervalMs: number,
): 'CONNECTED' | 'FAILED' | null {
  // Probe disabled (interval <= 0): only a user's own test ever wrote this,
  // and it is all there is to go on.
  if (intervalMs <= 0) return probeStatus;
  if (!checkedAt) return null;
  return now.getTime() - checkedAt.getTime() <=
    PROBE_FRESH_INTERVALS * intervalMs
    ? probeStatus
    : null;
}

export function classifyDataSourceHealth(input: {
  /** A running model (an enabled inference schedule) reads from it. Without
   *  one the source is not watched: no check, no alert, no purple plant. */
  monitored: boolean;
  probeStatus: 'CONNECTED' | 'FAILED' | null;
  /** Deployed models reading from this source whose fetch is failing. */
  fetchFailingModels: number;
}): DataSourceHealth {
  if (!input.monitored) return 'NOT_MONITORED';
  if (input.probeStatus === 'FAILED') return 'CONNECTION_FAILED';
  if (input.fetchFailingModels > 0) return 'FETCH_FAILED';
  if (input.probeStatus === 'CONNECTED') return 'CONNECTED';
  return 'UNKNOWN';
}

export function isDataSourceProblem(health: DataSourceHealth): boolean {
  return health === 'CONNECTION_FAILED' || health === 'FETCH_FAILED';
}
