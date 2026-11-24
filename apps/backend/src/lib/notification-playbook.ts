import type { ResidualSdStatus } from './residual-sd-health';
import {
  outOfRangeBandFor,
  sdBandFor,
  type DigestBand,
  type DigestThresholds,
} from '@/lib/notification-digest';

/**
 * MODEL-HEALTH-TIMELINE. What a model notification MEANS for the reader:
 * which part of the system it is about, whether the value on screen can be
 * trusted, what to do and who usually does it. One decider for every
 * surface that explains an event (the model's Health timeline today), so
 * two screens never give two different instructions for the same alert.
 *
 * The four problem categories follow the soft-sensor failure modes that
 * need DIFFERENT responses: a model that is not running (fix the platform),
 * bad input data (fix the instrument — never retrain on it), inputs outside
 * the training range (confirm the operating point), and predictions that
 * disagree with the lab (check the sample, then retrain).
 */
export type HealthCategory =
  | 'not-running'
  | 'input-data'
  | 'operating-range'
  | 'lab-mismatch'
  | 'activity';

/** Can the predicted value be used right now? */
export type ValueTrust = 'none' | 'unreliable' | 'caution' | 'ok';

export interface Playbook {
  category: HealthCategory;
  trust: ValueTrust;
  /** One imperative sentence, or null when nothing needs doing. */
  action: string | null;
  /** The role that usually acts on it — a hint, not an assignment. */
  owner: string | null;
}

export interface PlaybookInput {
  kind: string;
  reason?: string | null;
  toStatus?: string | null;
}

const NOT_RUNNING_REASONS = new Set([
  'SOURCE_UNREACHABLE',
  'STALE',
  'NO_PREDICTIONS',
]);

const ACTIVITY_PLAYBOOK: Playbook = {
  category: 'activity',
  trust: 'ok',
  action: null,
  owner: null,
};

export function playbookFor(input: PlaybookInput): Playbook {
  const { kind, reason } = input;

  if (kind === 'PREFLIGHT_FAILED') {
    return {
      category: 'not-running',
      trust: 'none',
      action:
        'Open the model to see which deploy check failed, fix it, then start the model again.',
      owner: 'Model owner',
    };
  }
  if (kind === 'RETRAIN_FAILED') {
    return {
      category: 'activity',
      trust: 'ok',
      action:
        'Open the Retrain tab to see the error, then retry. Production is unchanged.',
      owner: 'Model owner',
    };
  }
  if (kind === 'RETRAIN_SUCCEEDED') {
    return {
      category: 'activity',
      trust: 'ok',
      action: 'Compare the new version on the Retrain tab before promoting it.',
      owner: 'Model owner',
    };
  }
  if (kind === 'MONITORING_RECOVERED' || input.toStatus === 'normal') {
    return ACTIVITY_PLAYBOOK;
  }
  if (input.toStatus === 'offline') {
    return {
      category: 'not-running',
      trust: 'none',
      action:
        'The model is stopped or not producing predictions. Start it, or check its inference schedule.',
      owner: 'Model owner',
    };
  }

  if (reason && NOT_RUNNING_REASONS.has(reason)) {
    return {
      category: 'not-running',
      trust: 'none',
      action:
        reason === 'SOURCE_UNREACHABLE'
          ? 'Check the data source (PI server) connection and its credentials.'
          : 'Check that the inference schedule is running and the data source is reachable.',
      owner: 'Admin / IT',
    };
  }
  if (
    kind === 'SENSOR_FROZEN' ||
    reason === 'SENSOR_FROZEN' ||
    reason === 'BAD_DATA'
  ) {
    return {
      category: 'input-data',
      trust: 'unreliable',
      action:
        'Ask instrumentation to check the stuck or bad input tag. Do not retrain on this data.',
      owner: 'Instrument engineer',
    };
  }
  if (reason === 'DRIFT_WARN' || reason === 'DRIFT_CRITICAL') {
    return {
      category: 'operating-range',
      trust: reason === 'DRIFT_CRITICAL' ? 'unreliable' : 'caution',
      action:
        'Confirm with operations whether this is a new operating point. If it lasts, retrain with data that covers it.',
      owner: 'Process engineer',
    };
  }
  if (reason === 'RESIDUAL_SD_WARN' || reason === 'RESIDUAL_SD_CRITICAL') {
    return {
      category: 'lab-mismatch',
      trust: reason === 'RESIDUAL_SD_CRITICAL' ? 'unreliable' : 'caution',
      action:
        'Check the latest lab sample is valid first. If it is, retrain the model or roll back to a better version.',
      owner: 'Model owner',
    };
  }
  if (kind === 'MONITORING_ALERT' || kind === 'MONITORING_WARNING') {
    // A monitoring transition with no reason we know: still flag it.
    return {
      category: 'lab-mismatch',
      trust: kind === 'MONITORING_ALERT' ? 'unreliable' : 'caution',
      action: 'Open the Monitoring charts to see which check fired.',
      owner: 'Model owner',
    };
  }
  return ACTIVITY_PLAYBOOK;
}

/** The numbers behind one evaluation, as stored on the event (v1.5). */
export interface HealthEvidence {
  worstColumn: string | null;
  maxOutOfRangePct: number | null;
  sdRatio: number | null;
  warnSd: number | null;
  criticalSd: number | null;
  /** The residual verdict when it was stored; decides the residual band. */
  sdStatus?: ResidualSdStatus | null;
  frozenColumns: string[];
}

export type Diagnosis =
  | 'model-degraded'
  | 'new-operating-regime'
  | 'extrapolating'
  | 'bad-input-data'
  | 'healthy';

export interface DiagnosisResult {
  diagnosis: Diagnosis;
  /** One sentence naming the evidence behind the verdict. */
  summary: string;
  outOfRangeBand: DigestBand | null;
  residualBand: DigestBand | null;
}

const round1 = (v: number) => Math.round(v * 10) / 10;

/**
 * Reads the signals TOGETHER, which no single alert does: a high residual
 * with inputs in range is a degraded model, the same residual with inputs
 * outside the training range is a new regime, and a frozen tag makes every
 * other number suspect. Null when there is nothing to read.
 */
export function diagnose(
  e: HealthEvidence | null,
  thresholds: DigestThresholds,
): DiagnosisResult | null {
  if (!e) return null;
  const outOfRangeBand = outOfRangeBandFor(e.maxOutOfRangePct, thresholds);
  const residualBand = sdBandFor(
    e.sdRatio,
    e.warnSd,
    e.criticalSd,
    e.sdStatus ?? null,
  );
  const base = { outOfRangeBand, residualBand };

  if (e.frozenColumns.length > 0) {
    return {
      ...base,
      diagnosis: 'bad-input-data',
      summary: `${e.frozenColumns.join(', ')} stopped updating, so the prediction is built on a stuck value.`,
    };
  }
  if (outOfRangeBand === null && residualBand === null) return null;

  const outOfRange = outOfRangeBand === 'warn' || outOfRangeBand === 'crit';
  const residualHigh = residualBand === 'warn' || residualBand === 'crit';
  const where =
    e.worstColumn && e.maxOutOfRangePct !== null
      ? `${e.worstColumn} is outside its training range ${round1(e.maxOutOfRangePct)}% of the time`
      : 'Inputs are outside the training range';
  const residual =
    e.sdRatio !== null
      ? `the lab residual reached ${round1(e.sdRatio)} SD`
      : 'the lab residual is high';

  if (outOfRange && residualHigh) {
    return {
      ...base,
      diagnosis: 'new-operating-regime',
      summary: `${where}, and ${residual}: the plant is likely in a regime the model was not trained on.`,
    };
  }
  if (residualHigh) {
    return {
      ...base,
      diagnosis: 'model-degraded',
      summary: `Inputs are within the training range, but ${residual}: the model itself has drifted.`,
    };
  }
  if (outOfRange) {
    return {
      ...base,
      diagnosis: 'extrapolating',
      summary: `${where}, but the lab still agrees: watch it before retraining.`,
    };
  }
  return {
    ...base,
    diagnosis: 'healthy',
    summary: 'Inputs are within the training range and the lab agrees.',
  };
}

/** Narrows a stored payload's `evidence` (untyped Json) field by field. */
export function parseEvidence(raw: unknown): HealthEvidence | null {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    return null;
  }
  const o = raw as Record<string, unknown>;
  const num = (v: unknown) =>
    typeof v === 'number' && Number.isFinite(v) ? v : null;
  return {
    worstColumn: typeof o.worstColumn === 'string' ? o.worstColumn : null,
    maxOutOfRangePct: num(o.maxOutOfRangePct),
    sdRatio: num(o.sdRatio),
    warnSd: num(o.warnSd),
    criticalSd: num(o.criticalSd),
    sdStatus:
      o.sdStatus === 'UNKNOWN' ||
      o.sdStatus === 'OK' ||
      o.sdStatus === 'WARN' ||
      o.sdStatus === 'ALERT'
        ? o.sdStatus
        : null,
    frozenColumns: Array.isArray(o.frozenColumns)
      ? o.frozenColumns.filter((c): c is string => typeof c === 'string')
      : [],
  };
}
