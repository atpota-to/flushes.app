import { describe, expect, it } from 'vitest';
import { depthOf, insertReply, safeCount } from './flush-interactions';
import type { HydratedReply } from './types/interactions';

/**
 * These three used to exist once per surface — the feed, a profile and a
 * flush's permalink — which is exactly why none of them had a test: there was
 * no single thing to point one at. The pre-order rule in `insertReply` is the
 * one worth pinning. It is the difference between a locally-written nested
 * reply appearing under its parent and appearing at the bottom of the thread
 * indented under a stranger, and nothing about reading the function tells you
 * which of those it does.
 */

function reply(uri: string, parentUri: string, depth: number): HydratedReply {
  return {
    uri,
    cid: `cid-${uri}`,
    authorDid: 'did:plc:someone',
    authorHandle: 'someone.example',
    text: uri,
    rootUri: 'at://root',
    parentUri,
    createdAt: '2026-01-01T00:00:00.000Z',
    depth,
  };
}

const ROOT = 'at://root';

describe('safeCount', () => {
  it('passes through a whole positive number', () => {
    expect(safeCount(4)).toBe(4);
  });

  it('floors a fraction rather than rounding it', () => {
    expect(safeCount(4.9)).toBe(4);
  });

  it('treats every non-count as zero', () => {
    for (const value of [0, -1, NaN, Infinity, -Infinity, null, undefined, '3', {}, []]) {
      expect(safeCount(value)).toBe(0);
    }
  });
});

describe('depthOf', () => {
  it('reads a positive depth', () => {
    expect(depthOf(reply('at://a', ROOT, 2))).toBe(2);
  });

  it('floors rather than rounds', () => {
    expect(depthOf({ ...reply('at://a', ROOT, 0), depth: 2.7 })).toBe(2);
  });

  it('treats a top-level, absent, negative or NaN depth as zero', () => {
    expect(depthOf(reply('at://a', ROOT, 0))).toBe(0);
    for (const bad of [undefined, null, -1, NaN, '2']) {
      expect(depthOf({ ...reply('at://a', ROOT, 0), depth: bad as number })).toBe(0);
    }
  });
});

describe('insertReply', () => {
  it('appends a top-level reply, whose parent is the flush itself', () => {
    const list = [reply('at://a', ROOT, 0)];
    const next = insertReply(list, reply('at://b', ROOT, 0));
    expect(next.map((r) => r.uri)).toEqual(['at://a', 'at://b']);
  });

  it('appends when the parent is not in the list at all', () => {
    const list = [reply('at://a', ROOT, 0)];
    const next = insertReply(list, reply('at://x', 'at://missing', 1));
    expect(next.map((r) => r.uri)).toEqual(['at://a', 'at://x']);
  });

  it('puts a nested reply directly after its parent, not at the end', () => {
    // a
    // b
    const list = [reply('at://a', ROOT, 0), reply('at://b', ROOT, 0)];
    const next = insertReply(list, reply('at://a1', 'at://a', 1));
    expect(next.map((r) => r.uri)).toEqual(['at://a', 'at://a1', 'at://b']);
  });

  it('skips over the parent’s whole existing subtree', () => {
    // a
    //   a1
    //     a1a
    // b
    const list = [
      reply('at://a', ROOT, 0),
      reply('at://a1', 'at://a', 1),
      reply('at://a1a', 'at://a1', 2),
      reply('at://b', ROOT, 0),
    ];
    const next = insertReply(list, reply('at://a2', 'at://a', 1));
    // After a1's subtree, before b — not immediately after a, and not at the end.
    expect(next.map((r) => r.uri)).toEqual([
      'at://a',
      'at://a1',
      'at://a1a',
      'at://a2',
      'at://b',
    ]);
  });

  it('inserts at the end when the parent’s subtree runs to the end', () => {
    const list = [reply('at://a', ROOT, 0), reply('at://a1', 'at://a', 1)];
    const next = insertReply(list, reply('at://a2', 'at://a', 1));
    expect(next.map((r) => r.uri)).toEqual(['at://a', 'at://a1', 'at://a2']);
  });

  it('reads depth through depthOf, so a malformed depth cannot swallow a sibling', () => {
    // a1 claims depth NaN. Read raw it compares false against everything and the
    // walk stops early; read through depthOf it is 0, which is not deeper than
    // a's 0, so the walk still stops — and b keeps its place after the insert.
    const list = [
      reply('at://a', ROOT, 0),
      { ...reply('at://a1', 'at://a', 1), depth: NaN },
      reply('at://b', ROOT, 0),
    ];
    const next = insertReply(list, reply('at://a2', 'at://a', 1));
    expect(next.map((r) => r.uri)).toContain('at://a2');
    expect(next).toHaveLength(4);
  });

  it('does not mutate the list it was given', () => {
    const list = [reply('at://a', ROOT, 0)];
    const before = [...list];
    insertReply(list, reply('at://a1', 'at://a', 1));
    expect(list).toEqual(before);
  });
});
