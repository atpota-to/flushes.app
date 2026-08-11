import { describe, expect, it } from 'vitest';
import { RATE_LIMIT_MAX, RATE_LIMIT_WINDOW_MS, flushWaitMs } from './rate-limit';
import type { FlushEntry } from './types/flush';

const ME = 'did:plc:me';
const THEM = 'did:plc:them';
const NOW = Date.UTC(2026, 5, 1, 12, 0, 0);

function entry(uri: string, minutesAgo: number, authorDid = ME): FlushEntry {
  return {
    id: uri,
    uri,
    cid: `cid-${uri}`,
    authorDid,
    authorHandle: 'me.example',
    text: 'is flushing',
    emoji: '🚽',
    createdAt: new Date(NOW - minutesAgo * 60_000).toISOString(),
  };
}

describe('flushWaitMs', () => {
  it('allows a flush with nothing on record', () => {
    expect(flushWaitMs([[]], ME, NOW)).toBe(0);
  });

  it('allows the second flush of the window', () => {
    expect(flushWaitMs([[entry('at://a', 5)]], ME, NOW)).toBe(0);
  });

  it('refuses the third, and says how long until a slot frees', () => {
    // Two flushes, the older 10 minutes ago. It ages out 20 minutes from now.
    const wait = flushWaitMs([[entry('at://a', 10), entry('at://b', 2)]], ME, NOW);
    expect(wait).toBe(20 * 60_000);
  });

  it('ignores flushes that have aged out of the window', () => {
    const old = entry('at://old', RATE_LIMIT_WINDOW_MS / 60_000 + 1);
    expect(flushWaitMs([[old, entry('at://a', 1)]], ME, NOW)).toBe(0);
  });

  it('counts only this account', () => {
    const theirs = [entry('at://x', 1, THEM), entry('at://y', 2, THEM)];
    expect(flushWaitMs([theirs], ME, NOW)).toBe(0);
  });

  it('does not count one flush twice when it is in two lists at once', () => {
    // The regression. A flush sits in the optimistic list AND in the server
    // list from the moment Jetstream echoes it back, so counted naively a
    // single post filled the whole allowance and locked the box for 30 minutes.
    const one = entry('at://same', 1);
    const pending = [one];
    const confirmed = [one];
    expect(flushWaitMs([pending, confirmed], ME, NOW)).toBe(0);
  });

  it('still refuses when the duplicates really are distinct flushes', () => {
    const pending = [entry('at://b', 2)];
    const confirmed = [entry('at://a', 10)];
    expect(flushWaitMs([pending, confirmed], ME, NOW)).toBe(20 * 60_000);
  });

  it('de-dupes across more than two lists', () => {
    const one = entry('at://same', 1);
    expect(flushWaitMs([[one], [one], [one]], ME, NOW)).toBe(0);
  });

  it('allows anyone who is not signed in', () => {
    expect(flushWaitMs([[entry('at://a', 1), entry('at://b', 2)]], null, NOW)).toBe(0);
  });

  it('skips a record whose createdAt does not parse', () => {
    const bad: FlushEntry = { ...entry('at://bad', 1), createdAt: 'not a date' };
    expect(flushWaitMs([[bad, entry('at://a', 1)]], ME, NOW)).toBe(0);
  });

  it('a flush exactly at the window edge has already aged out', () => {
    const edge = entry('at://edge', RATE_LIMIT_WINDOW_MS / 60_000);
    expect(flushWaitMs([[edge, entry('at://a', 1)]], ME, NOW)).toBe(0);
  });

  it('never returns a negative wait', () => {
    const entries = Array.from({ length: RATE_LIMIT_MAX + 3 }, (_, i) => entry(`at://${i}`, i));
    expect(flushWaitMs([entries], ME, NOW)).toBeGreaterThanOrEqual(0);
  });
});
