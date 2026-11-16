import {
  needsQuietReset,
  dataSourceEventKey,
  decideDataSourceNotice,
  NO_FAILURES,
  nextFailureState,
  type FailureState,
} from './data-source-notify';

const t0 = new Date('2026-11-16T00:00:00.000Z');
const min = (n: number) => new Date(t0.getTime() + n * 60_000);
const MIN_SPAN = 7.5 * 60_000;

describe('nextFailureState', () => {
  it('background failures build a run and remember when it began', () => {
    const one = nextFailureState(NO_FAILURES, {
      ok: false,
      background: true,
      at: t0,
    });
    const two = nextFailureState(one, {
      ok: false,
      background: true,
      at: min(15),
    });
    expect(one).toEqual({ failStreak: 1, firstFailedAt: t0 });
    expect(two).toEqual({ failStreak: 2, firstFailedAt: t0 });
  });

  it("a user's own failed test never adds to the run", () => {
    const prev: FailureState = { failStreak: 1, firstFailedAt: t0 };
    expect(
      nextFailureState(prev, { ok: false, background: false, at: min(1) }),
    ).toBe(prev);
    expect(
      nextFailureState(NO_FAILURES, {
        ok: false,
        background: false,
        at: min(1),
      }),
    ).toBe(NO_FAILURES);
  });

  it('any success ends the run, whoever ran it', () => {
    const prev: FailureState = { failStreak: 3, firstFailedAt: t0 };
    expect(
      nextFailureState(prev, { ok: true, background: false, at: min(1) }),
    ).toEqual(NO_FAILURES);
  });
});

describe('decideDataSourceNotice', () => {
  const base = {
    state: { ...NO_FAILURES, notifiedDown: false },
    checkedAt: min(15),
    minSpanMs: MIN_SPAN,
  };

  it('one failed probe is not worth a message', () => {
    expect(
      decideDataSourceNotice({
        ...base,
        health: 'CONNECTION_FAILED',
        state: { failStreak: 1, firstFailedAt: t0, notifiedDown: false },
      }),
    ).toBeNull();
  });

  it('two failed probes a probe-interval apart send DOWN', () => {
    expect(
      decideDataSourceNotice({
        ...base,
        health: 'CONNECTION_FAILED',
        state: { failStreak: 2, firstFailedAt: t0, notifiedDown: false },
      }),
    ).toBe('DOWN');
  });

  it('two failures seconds apart (a restart) do not', () => {
    expect(
      decideDataSourceNotice({
        ...base,
        health: 'CONNECTION_FAILED',
        checkedAt: new Date(t0.getTime() + 40_000),
        state: { failStreak: 2, firstFailedAt: t0, notifiedDown: false },
      }),
    ).toBeNull();
  });

  it('a fetch failure needs no second confirmation', () => {
    expect(decideDataSourceNotice({ ...base, health: 'FETCH_FAILED' })).toBe(
      'DOWN',
    );
  });

  it('says it once per episode', () => {
    for (const health of ['CONNECTION_FAILED', 'FETCH_FAILED'] as const) {
      expect(
        decideDataSourceNotice({
          ...base,
          health,
          state: { failStreak: 5, firstFailedAt: t0, notifiedDown: true },
        }),
      ).toBeNull();
    }
  });

  it('RECOVERED only once the source is seen connecting, and only after a DOWN', () => {
    const told = { ...NO_FAILURES, notifiedDown: true };
    expect(
      decideDataSourceNotice({ ...base, health: 'CONNECTED', state: told }),
    ).toBe('RECOVERED');
    // Never checked, or never told it was down: nothing to say.
    expect(
      decideDataSourceNotice({ ...base, health: 'UNKNOWN', state: told }),
    ).toBeNull();
    expect(decideDataSourceNotice({ ...base, health: 'CONNECTED' })).toBeNull();
  });

  it('a connect that still cannot fetch is not recovered yet', () => {
    expect(
      decideDataSourceNotice({
        ...base,
        health: 'FETCH_FAILED',
        state: { ...NO_FAILURES, notifiedDown: true },
      }),
    ).toBeNull();
  });
});

describe('dataSourceEventKey', () => {
  it('is fixed for an episode and differs between down and up', () => {
    const a = dataSourceEventKey('src-1', 'DOWN', t0);
    expect(a).toBe(dataSourceEventKey('src-1', 'DOWN', t0));
    expect(a).not.toBe(dataSourceEventKey('src-1', 'RECOVERED', t0));
    expect(a).not.toBe(dataSourceEventKey('src-1', 'DOWN', min(30)));
  });
});

describe('a source that stops being monitored', () => {
  it('is cleared quietly — it owes nobody a "back online"', () => {
    expect(
      needsQuietReset('NOT_MONITORED', {
        failStreak: 0,
        firstFailedAt: null,
        notifiedDown: true,
      }),
    ).toBe(true);
    expect(
      needsQuietReset('NOT_MONITORED', {
        failStreak: 2,
        firstFailedAt: t0,
        notifiedDown: false,
      }),
    ).toBe(true);
  });

  it('nothing to clear is not a write, and a watched source is never reset', () => {
    expect(
      needsQuietReset('NOT_MONITORED', { ...NO_FAILURES, notifiedDown: false }),
    ).toBe(false);
    expect(
      needsQuietReset('CONNECTION_FAILED', {
        failStreak: 5,
        firstFailedAt: t0,
        notifiedDown: true,
      }),
    ).toBe(false);
  });

  it('never sends a notice either way', () => {
    expect(
      decideDataSourceNotice({
        health: 'NOT_MONITORED',
        state: { failStreak: 3, firstFailedAt: t0, notifiedDown: true },
        checkedAt: min(30),
        minSpanMs: MIN_SPAN,
      }),
    ).toBeNull();
  });
});
