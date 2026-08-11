import { describe, expect, it } from 'vitest';
import { insertByRecency, mergeByRecency } from './flush-order';
import type { FlushEntry } from './types/flush';

const DID = 'did:plc:someone';
const NOW = Date.UTC(2026, 5, 1, 12, 0, 0);

/** `hoursAgo` is relative to NOW, so the newest row has the smallest value. */
function entry(rkey: string, hoursAgo: number): FlushEntry {
  return {
    id: rkey,
    uri: `at://${DID}/im.flushing.right.now/${rkey}`,
    cid: `cid-${rkey}`,
    authorDid: DID,
    authorHandle: 'someone.example',
    text: 'is flushing',
    emoji: '🚽',
    createdAt: new Date(NOW - hoursAgo * 3600_000).toISOString(),
  };
}

const rkeys = (list: readonly FlushEntry[]) => list.map((e) => e.uri.split('/').pop());

describe('mergeByRecency', () => {
  it('keeps rows the reader had paged in that the new page does not carry', () => {
    // The regression: page one comes back on a reconnect and the pages below
    // it used to be replaced out of existence.
    const held = [entry('a', 1), entry('b', 2), entry('c', 3), entry('d', 4)];
    const pageOne = [entry('a', 1), entry('b', 2)];
    expect(rkeys(mergeByRecency(held, pageOne, NOW))).toEqual(['a', 'b', 'c', 'd']);
  });

  it('adds rows that arrived while the tab was away, newest first', () => {
    const held = [entry('b', 2), entry('c', 3)];
    const pageOne = [entry('new', 0), entry('b', 2)];
    expect(rkeys(mergeByRecency(held, pageOne, NOW))).toEqual(['new', 'b', 'c']);
  });

  it('returns the same array when there is nothing new, so React can bail out', () => {
    const held = [entry('a', 1), entry('b', 2)];
    expect(mergeByRecency(held, [entry('a', 1)], NOW)).toBe(held);
    expect(mergeByRecency(held, [], NOW)).toBe(held);
  });

  it('de-dupes by uri rather than by identity', () => {
    const held = [entry('a', 1)];
    // A separate object for the same record, as a refetch always produces.
    const merged = mergeByRecency(held, [entry('a', 1)], NOW);
    expect(merged).toHaveLength(1);
  });

  it('places several new rows correctly, not just the first', () => {
    // This is the case `reduce(insertByRecency, …)` gets wrong: reduce passes
    // the index as the third argument, which insertByRecency reads as `nowMs`,
    // so every row after the first is placed against a clock at the epoch.
    const held = [entry('mid', 5)];
    const incoming = [entry('newest', 0), entry('newer', 1), entry('older', 9)];
    expect(rkeys(mergeByRecency(held, incoming, NOW))).toEqual([
      'newest',
      'newer',
      'mid',
      'older',
    ]);
  });

  it('agrees with inserting the same rows one at a time', () => {
    const held = [entry('mid', 5)];
    const incoming = [entry('newest', 0), entry('newer', 1), entry('older', 9)];
    let oneAtATime: FlushEntry[] = held;
    for (const e of incoming) oneAtATime = insertByRecency(oneAtATime, e, NOW);
    expect(rkeys(mergeByRecency(held, incoming, NOW))).toEqual(rkeys(oneAtATime));
  });

  it('does not mutate the list it was given', () => {
    const held = [entry('a', 1)];
    const before = [...held];
    mergeByRecency(held, [entry('b', 2)], NOW);
    expect(held).toEqual(before);
  });

  it('merges into an empty list', () => {
    expect(rkeys(mergeByRecency([], [entry('a', 1), entry('b', 2)], NOW))).toEqual(['a', 'b']);
  });
});
