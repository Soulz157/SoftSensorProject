import {
  decideDelivery,
  shelveEndsAt,
  type Handling,
} from './notification-suppression';

const none: Handling = { ack: null, shelve: null, maintenance: null };
const at = new Date('2026-11-16T00:00:00.000Z');
const alert = (reason = 'RESIDUAL_SD_CRITICAL') => ({
  kind: 'MONITORING_ALERT',
  severity: 'CRITICAL',
  reason,
  toStatus: 'alert',
});
const warn = (reason = 'RESIDUAL_SD_WARN') => ({
  kind: 'MONITORING_WARNING',
  severity: 'WARNING',
  reason,
  toStatus: 'warning',
});
const recovered = {
  kind: 'MONITORING_RECOVERED',
  severity: 'INFO',
  reason: null,
  toStatus: 'normal',
};

describe('decideDelivery', () => {
  it('nothing handled → sent as before', () => {
    expect(decideDelivery(none, alert())).toEqual({
      deliver: true,
      why: 'no-handling',
    });
  });

  describe('rule B (acknowledged)', () => {
    const acked: Handling = {
      ...none,
      ack: { severity: 'WARNING', reason: 'RESIDUAL_SD_WARN' },
    };
    it('a repeat at the same level stays quiet', () => {
      expect(decideDelivery(acked, warn()).deliver).toBe(false);
    });
    it('an improvement stays quiet', () => {
      const ackedCritical: Handling = {
        ...none,
        ack: { severity: 'CRITICAL', reason: 'RESIDUAL_SD_CRITICAL' },
      };
      expect(decideDelivery(ackedCritical, warn()).deliver).toBe(false);
    });
    it('worse is sent', () => {
      expect(decideDelivery(acked, alert())).toEqual({
        deliver: true,
        why: 'worse',
      });
    });
    it('a new kind of problem is sent', () => {
      expect(decideDelivery(acked, warn('DRIFT_WARN'))).toEqual({
        deliver: true,
        why: 'new-problem',
      });
    });
    it('the recovery is sent', () => {
      expect(decideDelivery(acked, recovered)).toEqual({
        deliver: true,
        why: 'recovered',
      });
    });
  });

  describe('shelve', () => {
    const shelved = (scope: string, category: string | null): Handling => ({
      ...none,
      shelve: { scope, category, endsAt: at },
    });
    it('silences its own category', () => {
      expect(
        decideDelivery(shelved('CATEGORY', 'lab-mismatch'), alert()).deliver,
      ).toBe(false);
    });
    it('lets a different problem through', () => {
      expect(
        decideDelivery(shelved('CATEGORY', 'lab-mismatch'), {
          kind: 'SENSOR_FROZEN',
          severity: 'WARNING',
          reason: 'SENSOR_FROZEN',
          toStatus: 'frozen',
        }).deliver,
      ).toBe(true);
    });
    it('ALL silences everything, recovery included', () => {
      expect(
        decideDelivery(shelved('ALL', null), warn('DRIFT_WARN')).deliver,
      ).toBe(false);
      expect(decideDelivery(shelved('ALL', null), recovered).deliver).toBe(
        false,
      );
    });
  });

  it('plant maintenance silences everything', () => {
    const m: Handling = { ...none, maintenance: { endsAt: at } };
    expect(decideDelivery(m, alert())).toEqual({
      deliver: false,
      why: 'maintenance',
    });
    expect(decideDelivery(m, recovered).deliver).toBe(false);
  });
});

describe('shelveEndsAt', () => {
  it('offers the five durations and nothing longer than 7 days', () => {
    expect(shelveEndsAt(at, '4h')?.toISOString()).toBe(
      '2026-11-16T04:00:00.000Z',
    );
    expect(shelveEndsAt(at, '12h')?.toISOString()).toBe(
      '2026-11-16T12:00:00.000Z',
    );
    expect(shelveEndsAt(at, '7d')?.toISOString()).toBe(
      '2026-11-23T00:00:00.000Z',
    );
    expect(shelveEndsAt(at, '30d')).toBeNull();
  });
});
