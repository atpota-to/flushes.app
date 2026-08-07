import { describe, expect, it } from 'vitest';
import { assignDepths, buildThread, orderThread } from './thread-order';

/**
 * The two passes that turn a flat list of replies into a thread.
 *
 * This module was extracted from `api/flush/replies` when the feedback board
 * needed the same logic, and it had no tests of its own there — so most of what
 * is below is a first pass over behaviour that was already load-bearing on the
 * flush permalink. The cases that matter are the malformed ones: a reply's
 * `parent` is a pointer written by a stranger into their own repository, and
 * nothing guarantees it points at something real, something on this page, or
 * something that is not itself.
 */

const ROOT = 'at://did:plc:a/im.flushing.right.now/root';

/** A reply, in the three fields threading needs. */
const reply = (uri: string, parentUri: string, createdAt = '2026-01-01T00:00:00Z') => ({
  uri,
  parentUri,
  createdAt,
});

describe('assignDepths', () => {
  it('puts a direct reply at zero and each level one deeper', () => {
    const depths = assignDepths(
      [reply('a', ROOT), reply('b', 'a'), reply('c', 'b')],
      ROOT,
    );
    expect(depths.get('a')).toBe(0);
    expect(depths.get('b')).toBe(1);
    expect(depths.get('c')).toBe(2);
  });

  it('treats a reply whose parent is not on this page as top level', () => {
    // Deleted, filtered out, or past the limit. It renders unindented rather
    // than vanishing.
    const depths = assignDepths([reply('a', 'at://did:plc:a/x/gone')], ROOT);
    expect(depths.get('a')).toBe(0);
  });

  it('refuses to place a parent cycle', () => {
    // Trivial to write into a repo, and the reason this is a relaxation loop
    // rather than a recursive walk. Unplaced entries fall back to 0 at the
    // call site.
    const depths = assignDepths([reply('a', 'b'), reply('b', 'a')], ROOT);
    expect(depths.has('a')).toBe(false);
    expect(depths.has('b')).toBe(false);
  });

  it('refuses to place a reply that is its own parent', () => {
    expect(assignDepths([reply('a', 'a')], ROOT).has('a')).toBe(false);
  });

  it('terminates on a long chain', () => {
    // One relaxation pass per level, so a chain of N needs at most N passes.
    const chain = Array.from({ length: 200 }, (_, index) =>
      reply(`r${index}`, index === 0 ? ROOT : `r${index - 1}`),
    );
    const depths = assignDepths(chain, ROOT);
    expect(depths.get('r199')).toBe(199);
  });
});

describe('orderThread', () => {
  const withDepth = (uri: string, parentUri: string, depth: number, createdAt: string) => ({
    ...reply(uri, parentUri, createdAt),
    depth,
  });

  it('emits each reply immediately followed by its own subtree', () => {
    // The property the whole module exists for: a client can `map` this array
    // with an indent per depth and get a correct thread.
    const ordered = orderThread(
      [
        withDepth('a', ROOT, 0, '2026-01-01T00:00:00Z'),
        withDepth('b', ROOT, 0, '2026-01-02T00:00:00Z'),
        withDepth('a1', 'a', 1, '2026-01-03T00:00:00Z'),
        withDepth('a2', 'a', 1, '2026-01-04T00:00:00Z'),
        withDepth('a1a', 'a1', 2, '2026-01-05T00:00:00Z'),
      ],
      ROOT,
    );
    expect(ordered.map((entry) => entry.uri)).toEqual(['a', 'a1', 'a1a', 'a2', 'b']);
  });

  it('sorts siblings oldest first, not the flat array', () => {
    const ordered = orderThread(
      [
        withDepth('late', ROOT, 0, '2026-02-01T00:00:00Z'),
        withDepth('early', ROOT, 0, '2026-01-01T00:00:00Z'),
      ],
      ROOT,
    );
    expect(ordered.map((entry) => entry.uri)).toEqual(['early', 'late']);
  });

  it('holds orphans back to the end, in time order', () => {
    // A parent that was deleted, filtered or fell past the limit. They are
    // depth 0 like real top-level replies, but the top of the thread should be
    // the replies that genuinely answer the root.
    const ordered = orderThread(
      [
        withDepth('orphan', 'at://did:plc:a/x/gone', 0, '2026-01-01T00:00:00Z'),
        withDepth('real', ROOT, 0, '2026-02-01T00:00:00Z'),
      ],
      ROOT,
    );
    expect(ordered.map((entry) => entry.uri)).toEqual(['real', 'orphan']);
  });

  it('emits every reply exactly once, cycles included', () => {
    // Dropping a reply because of a bookkeeping mistake would be worse than
    // appending it, so anything unvisited is emitted rather than lost.
    const input = [
      withDepth('a', 'b', 0, '2026-01-01T00:00:00Z'),
      withDepth('b', 'a', 0, '2026-01-02T00:00:00Z'),
      withDepth('ok', ROOT, 0, '2026-01-03T00:00:00Z'),
    ];
    const ordered = orderThread(input, ROOT);
    expect(ordered).toHaveLength(3);
    expect(new Set(ordered.map((entry) => entry.uri)).size).toBe(3);
  });

  it('does not spin on a reply that is its own parent', () => {
    const ordered = orderThread([withDepth('a', 'a', 0, '2026-01-01T00:00:00Z')], ROOT);
    expect(ordered.map((entry) => entry.uri)).toEqual(['a']);
  });

  it('survives an unparseable timestamp', () => {
    // A comparator returning NaN corrupts the whole sort rather than one pair.
    const ordered = orderThread(
      [
        withDepth('bad', ROOT, 0, 'not a date'),
        withDepth('good', ROOT, 0, '2026-01-01T00:00:00Z'),
      ],
      ROOT,
    );
    expect(ordered).toHaveLength(2);
  });
});

describe('buildThread', () => {
  it('stamps depth and orders in one call', () => {
    const built = buildThread(
      [reply('a1', 'a', '2026-01-02T00:00:00Z'), reply('a', ROOT, '2026-01-01T00:00:00Z')],
      ROOT,
    );
    expect(built.map((entry) => [entry.uri, entry.depth])).toEqual([
      ['a', 0],
      ['a1', 1],
    ]);
  });

  it("keeps the caller's own fields", () => {
    const built = buildThread([{ ...reply('a', ROOT), text: 'hello' }], ROOT);
    expect(built[0].text).toBe('hello');
  });
});
