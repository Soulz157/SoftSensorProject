import {
  classifyDataSourceHealth,
  freshProbeStatus,
  isDataSourceProblem,
  isFetchFailing,
  isProbedSourceType,
} from './data-source-health';

const fetchFail = {
  status: 'FAILED',
  failureReason: 'Materialize failed: PI timed out',
  inputKey: null,
};
const ok = { status: 'SUCCEEDED', failureReason: null, inputKey: 'k' };

describe('isFetchFailing', () => {
  it('needs a trailing run of 3 fetch failures, newest first', () => {
    expect(isFetchFailing([fetchFail, fetchFail, fetchFail])).toBe(true);
    expect(isFetchFailing([fetchFail, fetchFail])).toBe(false);
    expect(isFetchFailing([ok, fetchFail, fetchFail, fetchFail])).toBe(false);
  });

  it('a SKIPPED window breaks the run (a quiet plant is not a fault)', () => {
    const skipped = { status: 'SKIPPED', failureReason: null, inputKey: null };
    expect(isFetchFailing([fetchFail, skipped, fetchFail])).toBe(false);
  });

  it('a failure that is not the fetch never blames the source', () => {
    const prep = {
      status: 'FAILED',
      failureReason: 'Inference prep failed: no featureSpecKey',
      inputKey: null,
    };
    // Fetched fine (a frame was written), then scoring failed.
    const scoring = {
      status: 'FAILED',
      failureReason: 'Materialize failed: should not matter',
      inputKey: 'raw/x.parquet',
    };
    expect(isFetchFailing([prep, prep, prep])).toBe(false);
    expect(isFetchFailing([scoring, scoring, scoring])).toBe(false);
    expect(isFetchFailing([fetchFail, prep, fetchFail])).toBe(false);
  });

  it('nothing yet is not failing', () => {
    expect(isFetchFailing([])).toBe(false);
  });
});

describe('classifyDataSourceHealth', () => {
  it('a failed probe wins over everything', () => {
    expect(
      classifyDataSourceHealth({
        monitored: true,
        probeStatus: 'FAILED',
        fetchFailingModels: 2,
      }),
    ).toBe('CONNECTION_FAILED');
  });

  it('connects but a model cannot fetch: FETCH_FAILED', () => {
    expect(
      classifyDataSourceHealth({
        monitored: true,
        probeStatus: 'CONNECTED',
        fetchFailingModels: 1,
      }),
    ).toBe('FETCH_FAILED');
  });

  it('unchecked is UNKNOWN, never CONNECTED', () => {
    expect(
      classifyDataSourceHealth({
        monitored: true,
        probeStatus: null,
        fetchFailingModels: 0,
      }),
    ).toBe('UNKNOWN');
    expect(
      classifyDataSourceHealth({
        monitored: true,
        probeStatus: null,
        fetchFailingModels: 1,
      }),
    ).toBe('FETCH_FAILED');
  });

  it('connected with healthy fetches', () => {
    expect(
      classifyDataSourceHealth({
        monitored: true,
        probeStatus: 'CONNECTED',
        fetchFailingModels: 0,
      }),
    ).toBe('CONNECTED');
  });
});

describe('helpers', () => {
  it('only the two failures are problems', () => {
    expect(isDataSourceProblem('CONNECTION_FAILED')).toBe(true);
    expect(isDataSourceProblem('FETCH_FAILED')).toBe(true);
    expect(isDataSourceProblem('UNKNOWN')).toBe(false);
    expect(isDataSourceProblem('CONNECTED')).toBe(false);
  });

  it('csv files and (for now) REST sources are never probed', () => {
    expect(isProbedSourceType('aveva')).toBe(true);
    expect(isProbedSourceType('sql')).toBe(true);
    expect(isProbedSourceType('csv')).toBe(false);
    expect(isProbedSourceType('api')).toBe(false);
  });
});

describe('monitored or not', () => {
  it('a source no running model reads from is NOT_MONITORED, whatever it last said', () => {
    for (const probeStatus of ['FAILED', 'CONNECTED', null] as const) {
      expect(
        classifyDataSourceHealth({
          monitored: false,
          probeStatus,
          fetchFailingModels: 0,
        }),
      ).toBe('NOT_MONITORED');
    }
    expect(isDataSourceProblem('NOT_MONITORED')).toBe(false);
  });
});

describe('freshProbeStatus', () => {
  const now = new Date('2026-11-16T01:00:00.000Z');
  const min = (n: number) => new Date(now.getTime() - n * 60_000);
  const interval = 15 * 60_000;

  it('keeps an answer up to three intervals old', () => {
    expect(freshProbeStatus('FAILED', min(44), now, interval)).toBe('FAILED');
    expect(freshProbeStatus('CONNECTED', min(5), now, interval)).toBe(
      'CONNECTED',
    );
  });

  it('an older answer reads as not checked (the probe stopped, or it only just became monitored)', () => {
    expect(freshProbeStatus('FAILED', min(46), now, interval)).toBeNull();
    expect(freshProbeStatus('CONNECTED', null, now, interval)).toBeNull();
  });

  it('with the probe switched off, a user’s own test is all there is', () => {
    expect(freshProbeStatus('FAILED', min(999), now, 0)).toBe('FAILED');
  });
});
