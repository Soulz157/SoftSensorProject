/**
 * THE OUTPUT-ERROR AXIS of model health: are the model's live errors still
 * the size they were when it was accepted?
 *
 * Every other health signal watches the model's INPUTS or its PLUMBING:
 * `SOURCE_UNREACHABLE`/`STALE`/`NO_PREDICTIONS` say the schedule is not
 * delivering, `BAD_DATA`/`SENSOR_FROZEN` say the readings are wrong, and
 * `DRIFT_*` says the feature distribution has moved. None of them looks at
 * whether the model is still RIGHT. This axis does.
 *
 * THE RULE (by share, replacing MODEL-SERVE-046's worst-single-point rule):
 * take every joined (predicted, actual) pair of the LATEST 24 HOURS of joined
 * windows and measure each |residual| against the model's reference residual
 * SD (`lib/model-version-residual-sd.ts`, the run's own test-split SD).
 *   - ALERT when more than `ALERT_SHARE` of the points are beyond
 *     `criticalSd` x SD;
 *   - WARN when more than `WARN_SHARE` of them are beyond `warnSd` x SD.
 * Defaults 2 and 3 SD: the same guard lines the Residual chart draws, from
 * the same reference SD, so a point outside a line on the chart is a point
 * this rule counts.
 *
 * WHY A SHARE AND NOT THE WORST POINT. The bands are PER-POINT bands: a
 * healthy model puts 4.55% of its points beyond 2 SD and 0.27% beyond 3 SD.
 * Judging a day of hourly lab pairs (24 points) by its worst one meant a
 * healthy model warned on ~67% of days and alerted on ~6%. With the shares
 * below, a healthy model warns on ~2% of such days and alerts on ~0.2%. A
 * sparse lab is unchanged: with one pair a day, 1 of 1 is 100%, so one point
 * beyond 3 SD is still an alert.
 *
 * WHY THE RESIDUALS ARE STORED PER WINDOW. `InferenceWindowTruth` keeps
 * pooled SUMS, which can grade a spread but cannot count points beyond a
 * band. The join already holds every residual in memory, so it records them
 * (`absResiduals`, one per pair) and this axis reads them with one query, no
 * object read. A window whose list does not hold all `n` residuals (joined
 * before they were kept) is NOT evidence: it is skipped, never read as zero.
 *
 * WHY "LATEST 24 H" IS ANCHORED TO THE NEWEST JOINED WINDOW, NOT TO NOW. A
 * residual needs a MEASURED lab actual, and the join only runs once a window
 * is `truthLagMinutes` old (a day, for a daily lab). A cut at `now - 24h`
 * would be empty by construction and the axis UNKNOWN forever. Anchoring to
 * the newest joined window keeps "the latest day of evidence" meaningful, and
 * `RESIDUAL_POINT_STALE_HOURS` stops a stale verdict outliving its evidence.
 *
 * Sign convention: `live-error.ts` uses `residual = predicted - actual`; only
 * the magnitude is used here.
 */
export type ResidualSdStatus = 'UNKNOWN' | 'OK' | 'WARN' | 'ALERT';

export interface ResidualPointWindow {
  windowStart: Date;
  /** Joined pairs in the window. A window with `n <= 0` carries no evidence. */
  n: number;
  /** Every pair's |predicted - actual|. Evidence only when it holds all `n`. */
  absResiduals: readonly number[];
}

export interface ResidualSdVerdict {
  status: ResidualSdStatus;
  /** Worst single |residual| in the judged span. Null when none. */
  worstAbsResidual: number | null;
  /** `worstAbsResidual / baselineSd` — how many SDs out the worst point is.
   *  Null whenever the verdict is UNKNOWN. Reported beside the shares; it no
   *  longer decides the status on its own. */
  ratio: number | null;
  /** What the figure was measured against: JOINED lab pairs, or — only while
   *  none exists — the last reported lab value carried forward ('held', see
   *  `lib/held-deviation.ts`). Null when there is no evidence at all. */
  basis: 'pairs' | 'held' | null;
  /** The reference SD the points were measured against. */
  baselineSd: number | null;
  /** Joined pairs judged (0 for a held value). */
  n: number;
  /** Points beyond `warnSd` x SD (those beyond `criticalSd` included). */
  overWarn: number;
  /** Points beyond `criticalSd` x SD. */
  overCritical: number;
  /** `overWarn / points` and `overCritical / points`; null when none. */
  shareOverWarn: number | null;
  shareOverCritical: number | null;
}

export interface ResidualSdThresholds {
  /** Multiple of the reference SD beyond which a point counts toward WARN. */
  warnSd: number;
  /** Multiple of the reference SD beyond which a point counts toward ALERT. */
  criticalSd: number;
}

/** More than this share of the points beyond `warnSd` x SD is a WARNING. */
export const WARN_SHARE = 0.15;

/** More than this share of the points beyond `criticalSd` x SD is an ALERT. */
export const ALERT_SHARE = 0.05;

/** How much joined history is judged, counted back from the newest joined
 *  window (see the header for why not from now). */
export const RESIDUAL_POINT_HOURS = 24;

/** Evidence older than this, measured from now, grades nothing. */
export const RESIDUAL_POINT_STALE_HOURS = 7 * 24;

/**
 * HOW FAR BACK joined windows are READ, in days — the query bound shared by
 * the detail page's `getHealthStatus` and the list's `deriveDeployStatuses`,
 * so the two badges grade the same model from the same sample. Wider than
 * the judged span on purpose: the 24 h cut is applied in memory off the
 * newest joined window, which needs those windows in hand.
 */
export const TRUTH_POOL_DAYS = 30;

/** The cutoff itself, so no caller re-derives the arithmetic. */
export function truthPoolSince(now: Date = new Date()): Date {
  return new Date(now.getTime() - TRUTH_POOL_DAYS * 24 * 60 * 60 * 1000);
}

const HOUR_MS = 60 * 60 * 1000;

/** A window counts only when every one of its pairs' residuals was kept. */
function isRecorded(w: ResidualPointWindow): boolean {
  return (
    w.n > 0 &&
    w.absResiduals.length === w.n &&
    w.absResiduals.every((v) => Number.isFinite(v))
  );
}

/**
 * Grade a model's latest residuals against its reference SD, by the share of
 * points beyond each band (see the header).
 *
 * UNKNOWN — never OK — whenever the comparison cannot be made: no reference
 * SD, no recorded pairs, or evidence gone stale. "We cannot tell" and "it is
 * fine" are different answers, and collapsing them is how a monitoring axis
 * goes quietly green on a model nobody is actually watching.
 */
export function classifyResidualPoints(input: {
  windows: readonly ResidualPointWindow[];
  /** From `baselineResidualSd` — null when the version has none. */
  baselineSd: number | null;
  thresholds: ResidualSdThresholds;
  /** Used ONLY when no recorded pair exists. */
  heldFallback?: { worstAbsResidual: number } | null;
  now?: Date;
}): ResidualSdVerdict {
  const { baselineSd, thresholds } = input;
  const now = input.now ?? new Date();

  const unknown: ResidualSdVerdict = {
    status: 'UNKNOWN',
    worstAbsResidual: null,
    ratio: null,
    basis: null,
    baselineSd,
    n: 0,
    overWarn: 0,
    overCritical: 0,
    shareOverWarn: null,
    shareOverCritical: null,
  };

  const evidence = input.windows.filter(isRecorded);
  if (evidence.length === 0) {
    // No recorded pair yet. Grade the held deviation instead, if there is
    // one: a single value, so it decides alone (1 of 1).
    const held = input.heldFallback;
    if (!held || !Number.isFinite(held.worstAbsResidual)) return unknown;
    if (baselineSd === null || !(baselineSd > 0)) {
      return { ...unknown, worstAbsResidual: held.worstAbsResidual };
    }
    return {
      ...grade([held.worstAbsResidual], baselineSd, thresholds),
      basis: 'held',
      n: 0,
    };
  }

  const newest = Math.max(...evidence.map((w) => w.windowStart.getTime()));
  const points = evidence
    .filter(
      (w) => w.windowStart.getTime() >= newest - RESIDUAL_POINT_HOURS * HOUR_MS,
    )
    .flatMap((w) => [...w.absResiduals]);
  const worstAbsResidual = Math.max(...points);

  if (baselineSd === null || !(baselineSd > 0)) {
    return { ...unknown, worstAbsResidual, n: points.length };
  }
  if (now.getTime() - newest > RESIDUAL_POINT_STALE_HOURS * HOUR_MS) {
    return { ...unknown, worstAbsResidual, n: points.length };
  }

  return { ...grade(points, baselineSd, thresholds), basis: 'pairs' };
}

/** Count points STRICTLY beyond each band (a point on a guard line is on the
 *  band, not outside it) and turn the shares into a status. */
function grade(
  points: readonly number[],
  sd: number,
  thresholds: ResidualSdThresholds,
): ResidualSdVerdict {
  const n = points.length;
  const overWarn = points.filter((v) => v > thresholds.warnSd * sd).length;
  const overCritical = points.filter(
    (v) => v > thresholds.criticalSd * sd,
  ).length;
  const shareOverWarn = overWarn / n;
  const shareOverCritical = overCritical / n;
  const worstAbsResidual = Math.max(...points);
  return {
    status:
      shareOverCritical > ALERT_SHARE
        ? 'ALERT'
        : shareOverWarn > WARN_SHARE
          ? 'WARN'
          : 'OK',
    worstAbsResidual,
    ratio: worstAbsResidual / sd,
    basis: 'pairs',
    baselineSd: sd,
    n,
    overWarn,
    overCritical,
    shareOverWarn,
    shareOverCritical,
  };
}
