import {
  notificationHeadline,
  type HeadlineInput,
} from './notification-headline';

const base = { modelName: 'TS-101' };

describe('notificationHeadline', () => {
  const cases: Array<[string, HeadlineInput, string, boolean]> = [
    // [name, input, headline, hasHint]
    [
      'enters alert',
      {
        ...base,
        kind: 'MONITORING_ALERT',
        fromStatus: 'warning',
        toStatus: 'alert',
      },
      'TS-101 is critical',
      true,
    ],
    [
      'alert with a new reason',
      {
        ...base,
        kind: 'MONITORING_ALERT',
        fromStatus: 'alert',
        toStatus: 'alert',
      },
      'TS-101 is still critical',
      true,
    ],
    [
      'enters warning from normal',
      {
        ...base,
        kind: 'MONITORING_WARNING',
        fromStatus: 'normal',
        toStatus: 'warning',
      },
      'TS-101 needs attention',
      true,
    ],
    [
      'enters warning with no prior status',
      {
        ...base,
        kind: 'MONITORING_WARNING',
        fromStatus: null,
        toStatus: 'warning',
      },
      'TS-101 needs attention',
      true,
    ],
    [
      'alert eases to warning',
      {
        ...base,
        kind: 'MONITORING_WARNING',
        fromStatus: 'alert',
        toStatus: 'warning',
      },
      'TS-101 improved to warning',
      false,
    ],
    [
      'warning with a new reason',
      {
        ...base,
        kind: 'MONITORING_WARNING',
        fromStatus: 'warning',
        toStatus: 'warning',
      },
      'TS-101 still needs attention',
      true,
    ],
    [
      'sensor frozen',
      {
        ...base,
        kind: 'SENSOR_FROZEN',
        fromStatus: 'normal',
        toStatus: 'frozen',
      },
      'TS-101: an input sensor stopped updating',
      true,
    ],
    [
      'recovered',
      {
        ...base,
        kind: 'MONITORING_RECOVERED',
        fromStatus: 'alert',
        toStatus: 'normal',
      },
      'TS-101 is back to normal',
      false,
    ],
    [
      'preflight failed',
      { ...base, kind: 'PREFLIGHT_FAILED' },
      "TS-101 couldn't start",
      true,
    ],
    [
      'started',
      { ...base, kind: 'MODEL_STARTED' },
      'TS-101 is now running',
      false,
    ],
    [
      'stopped',
      { ...base, kind: 'MODEL_STOPPED' },
      'TS-101 was stopped',
      false,
    ],
    [
      'promoted',
      { ...base, kind: 'VERSION_PROMOTED', versionNumber: 4 },
      'TS-101 now runs v4',
      false,
    ],
    [
      'rolled back',
      { ...base, kind: 'ROLLED_BACK', versionNumber: 3 },
      'TS-101 rolled back to v3',
      false,
    ],
    [
      'retrain succeeded',
      { ...base, kind: 'RETRAIN_SUCCEEDED', versionNumber: 5 },
      'TS-101 retrained — v5 ready to review',
      false,
    ],
    [
      'retrain succeeded, no version',
      { ...base, kind: 'RETRAIN_SUCCEEDED' },
      'TS-101 retrained',
      false,
    ],
    [
      'retrain failed',
      { ...base, kind: 'RETRAIN_FAILED' },
      'TS-101 retraining failed',
      true,
    ],
    [
      'unknown kind',
      { ...base, kind: 'SOMETHING_NEW' },
      'TS-101: something new',
      false,
    ],
  ];

  it.each(cases)('%s', (_name, input, headline, hasHint) => {
    const out = notificationHeadline(input);
    expect(out.headline).toBe(headline);
    expect(out.hint !== null).toBe(hasHint);
  });
});
