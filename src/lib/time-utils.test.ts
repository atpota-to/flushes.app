import { describe, expect, it } from 'vitest';

import { formatFlushDate, formatRelativeTime } from './time-utils';

/** A fixed "now" so every case below is a pure function of its input. */
const NOW = Date.parse('2026-04-21T12:00:00.000Z');
const ago = (seconds: number) => new Date(NOW - seconds * 1000).toISOString();

describe('formatRelativeTime', () => {
  it('steps through the units', () => {
    expect(formatRelativeTime(ago(5), NOW)).toBe('just now');
    expect(formatRelativeTime(ago(59), NOW)).toBe('just now');
    expect(formatRelativeTime(ago(60), NOW)).toBe('1m ago');
    expect(formatRelativeTime(ago(59 * 60), NOW)).toBe('59m ago');
    expect(formatRelativeTime(ago(60 * 60), NOW)).toBe('1h ago');
    expect(formatRelativeTime(ago(23 * 3600), NOW)).toBe('23h ago');
    expect(formatRelativeTime(ago(24 * 3600), NOW)).toBe('1d ago');
    expect(formatRelativeTime(ago(6 * 86400), NOW)).toBe('6d ago');
    expect(formatRelativeTime(ago(7 * 86400), NOW)).toBe('1w ago');
    expect(formatRelativeTime(ago(4 * 7 * 86400), NOW)).toBe('4w ago');
  });

  it('switches to a date past five weeks', () => {
    expect(formatRelativeTime(ago(5 * 7 * 86400), NOW)).toBe('March 17, 2026');
  });

  it('pins that date to en-US, so SSR and hydration agree', () => {
    // The old fallback was a bare `toLocaleDateString()`, which reads the host
    // locale: `21/04/2026` on a machine in London and `4/21/2026` on one in
    // New York, for the same row.
    const formatted = formatRelativeTime(ago(400 * 86400), NOW);
    expect(formatted).toMatch(/^[A-Z][a-z]+ \d{1,2}, \d{4}$/);
  });

  it('does not call a future timestamp "just now"', () => {
    // A record dated next year is not a fresh flush, and the old code said it
    // was: the negative difference fell straight into the first branch.
    const nextYear = new Date(NOW + 365 * 86400 * 1000).toISOString();
    expect(formatRelativeTime(nextYear, NOW)).toBe('April 21, 2027');
  });

  it('still forgives clock skew inside a minute', () => {
    // A PDS a few seconds ahead of this server is routine, and the flush really
    // did just happen.
    const skewed = new Date(NOW + 20 * 1000).toISOString();
    expect(formatRelativeTime(skewed, NOW)).toBe('just now');
  });

  it('prints nothing for a timestamp that will not parse', () => {
    // Reachable: `createdAt` comes out of a record body, which is whatever the
    // author's client wrote. This used to render the literal "Invalid Date".
    expect(formatRelativeTime('not a date', NOW)).toBe('');
    expect(formatRelativeTime('', NOW)).toBe('');
    expect(formatRelativeTime(null, NOW)).toBe('');
    expect(formatRelativeTime(undefined, NOW)).toBe('');
  });

  it('handles the year-1 row the index actually holds', () => {
    expect(formatRelativeTime('0001-01-01T00:00:00.000Z', NOW)).toBe('January 1, 1');
  });
});

describe('formatFlushDate', () => {
  it('formats in UTC regardless of the host zone', () => {
    // 23:30 UTC is the 20th in New York. Pinning to UTC is what keeps one
    // permalink from unfurling with two dates.
    expect(formatFlushDate('2026-04-21T23:30:00.000Z')).toBe('April 21, 2026');
  });

  it('returns null rather than a string for absent or bad input', () => {
    expect(formatFlushDate(null)).toBeNull();
    expect(formatFlushDate(undefined)).toBeNull();
    expect(formatFlushDate('')).toBeNull();
    expect(formatFlushDate('not a date')).toBeNull();
  });
});
