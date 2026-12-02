import {
  DAY_MS,
  daysLeftOf,
  dedupeKeyFor,
  severityFor,
  thresholdFor,
} from './subscription-expiry.logic';

const NOW = new Date('2026-11-10T00:00:00.000Z');
const inDays = (days: number) => new Date(NOW.getTime() + days * DAY_MS);

describe('daysLeftOf', () => {
  it('rounds a partial day UP so a plan never reads as having fewer days than it has', () => {
    expect(daysLeftOf(inDays(6.2), NOW)).toBe(7);
    expect(daysLeftOf(inDays(0.01), NOW)).toBe(1);
    expect(daysLeftOf(inDays(7), NOW)).toBe(7);
  });

  it('is 0 at the exact end and negative after it', () => {
    expect(daysLeftOf(NOW, NOW)).toBe(0);
    expect(daysLeftOf(inDays(-2), NOW)).toBe(-2);
  });
});

describe('thresholdFor — 30, 7 and 1 days', () => {
  it.each([
    [31, null],
    [30, 30],
    [29, 30],
    [8, 30],
    [7, 7],
    [2, 7],
    [1, 1],
  ])('%i days left -> %s', (daysLeft, expected) => {
    expect(thresholdFor(daysLeft)).toBe(expected);
  });

  it('puts a plan bought with 5 days left in the 7-day band, never the 30-day one', () => {
    expect(thresholdFor(5)).toBe(7);
  });
});

describe('severityFor', () => {
  it('is INFO at 30 days and WARNING at 7 and 1', () => {
    expect(severityFor(30)).toBe('INFO');
    expect(severityFor(7)).toBe('WARNING');
    expect(severityFor(1)).toBe('WARNING');
  });
});

describe('dedupeKeyFor', () => {
  it('is distinct per subscription and per threshold', () => {
    const keys = new Set([
      dedupeKeyFor('a', 30),
      dedupeKeyFor('a', 7),
      dedupeKeyFor('a', 1),
      dedupeKeyFor('a', 'EXPIRED'),
      dedupeKeyFor('b', 7),
    ]);
    expect(keys.size).toBe(5);
    expect(dedupeKeyFor('a', 7)).toBe('sub:a:T-7');
    expect(dedupeKeyFor('a', 'EXPIRED')).toBe('sub:a:EXPIRED');
  });
});
