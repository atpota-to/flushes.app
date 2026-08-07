/**
 * Turning a flat list of replies into a thread.
 *
 * Two steps, and both of them are about what happens when the data is wrong,
 * because a reply's `parent` is a pointer written by a stranger into their own
 * repository and nothing anywhere guarantees it points at something real, or
 * something on this page, or something that is not itself.
 *
 *   `assignDepths` works out how far in each reply sits.
 *   `orderThread` puts them in reading order: pre-order depth-first, each reply
 *   immediately followed by its own subtree.
 *
 * Emitting the array already in tree order is what makes the naive render —
 * `replies.map(...)` with an indent per `depth` — correct. That is the render
 * every client writes, and the depth field alone cannot rescue it: a
 * depth-major array (every depth 0, then every depth 1) puts a nested reply
 * several screens below the thing it answers, indented under whatever happened
 * to land above it.
 *
 * Extracted from `api/flush/replies` when the feedback board needed the same
 * two functions for `app.userinput.reply`. They are the same shape of problem
 * — a set of records each naming a parent, rooted at a subject — so they are
 * one implementation over a minimal interface rather than two copies that will
 * drift. The only thing either caller has to do is spell "this reply answers
 * the root" as `parentUri === rootUri`; the feedback route normalises its
 * optional `parent` field to exactly that before calling in.
 */

/** The three fields threading needs. Callers pass their own richer types. */
export interface Threadable {
  uri: string;
  parentUri: string;
  /** Only used to order siblings. An unparseable value sorts as the epoch. */
  createdAt: string;
}

/**
 * Work out how deep in the thread each reply sits.
 *
 * A reply is at depth 0 when its parent is the root itself, or when its parent
 * is not in this page at all — deleted, filtered out, or past the limit.
 * Orphans render unindented rather than vanishing; `orderThread` then places
 * them after the replies that really do answer the root.
 *
 * The rest is one relaxation pass per level: each pass places the replies whose
 * parent already has a depth. A chain of N replies needs at most N passes, so
 * anything still unplaced when the loop ends is in a parent cycle (A's parent
 * is B, B's parent is A — trivial to write into a repo, and the reason this is
 * not a recursive walk). Those fall back to depth 0 through the lookup at the
 * call site.
 */
export function assignDepths(
  replies: readonly Threadable[],
  rootUri: string,
): Map<string, number> {
  const present = new Set(replies.map((reply) => reply.uri));
  const depths = new Map<string, number>();

  for (const reply of replies) {
    if (reply.parentUri === rootUri || !present.has(reply.parentUri)) depths.set(reply.uri, 0);
  }

  for (let pass = 0; pass < replies.length && depths.size < replies.length; pass++) {
    let placed = false;
    for (const reply of replies) {
      if (depths.has(reply.uri)) continue;
      const parentDepth = depths.get(reply.parentUri);
      if (parentDepth === undefined) continue;
      depths.set(reply.uri, parentDepth + 1);
      placed = true;
    }
    if (!placed) break;
  }

  return depths;
}

/**
 * Put the thread in reading order: pre-order depth-first, each reply
 * immediately followed by its own subtree, siblings oldest first.
 *
 * `depth` is left exactly as `assignDepths` computed it; this only reorders.
 *
 * A reply is treated as a child only when its parent is on this page *and* the
 * depth pass placed it one level below that parent. That test is what keeps the
 * walk finite: a repo can contain a parent cycle (A's parent is B, B's parent
 * is A) or a reply that is its own parent, `assignDepths` refuses to place
 * either, and neither can therefore be attached as a child of anything. They
 * fall out as roots instead, which is where a thing with no locatable parent
 * belongs.
 *
 * Orphans — a parent that was deleted, filtered or fell past the limit — are
 * depth 0 like real top-level replies but are held back to the end, in time
 * order, so the top of the thread is the replies that genuinely answer the
 * root.
 */
export function orderThread<T extends Threadable & { depth: number }>(
  replies: readonly T[],
  rootUri: string,
): T[] {
  const byUri = new Map(replies.map((reply) => [reply.uri, reply]));
  const children = new Map<string, T[]>();
  const topLevel: T[] = [];
  const orphans: T[] = [];

  for (const reply of replies) {
    const parent = byUri.get(reply.parentUri);
    if (parent && parent.uri !== reply.uri && reply.depth === parent.depth + 1) {
      const siblings = children.get(reply.parentUri);
      if (siblings) siblings.push(reply);
      else children.set(reply.parentUri, [reply]);
    } else if (reply.parentUri === rootUri) {
      topLevel.push(reply);
    } else {
      orphans.push(reply);
    }
  }

  const oldestFirst = (a: T, b: T) => timeValue(a.createdAt) - timeValue(b.createdAt);

  // Sorting every sibling list, rather than the flat array, is what makes the
  // response stable across requests.
  topLevel.sort(oldestFirst);
  orphans.sort(oldestFirst);
  for (const siblings of children.values()) siblings.sort(oldestFirst);

  const ordered: T[] = [];
  const emitted = new Set<string>();

  const walk = (reply: T): void => {
    if (emitted.has(reply.uri)) return;
    emitted.add(reply.uri);
    ordered.push(reply);
    for (const child of children.get(reply.uri) ?? []) walk(child);
  };

  for (const reply of topLevel) walk(reply);
  for (const reply of orphans) walk(reply);

  // Nothing should be left — every reply is a child, a top-level reply or an
  // orphan — but dropping a reply because of a bookkeeping mistake here would
  // be worse than appending it, so anything unvisited is emitted rather than
  // lost.
  for (const reply of replies) if (!emitted.has(reply.uri)) ordered.push(reply);

  return ordered;
}

/**
 * Sortable time. A comparator that returns NaN corrupts the whole sort rather
 * than one pair, and defaulting to 0 costs nothing.
 */
function timeValue(createdAt: string): number {
  const parsed = Date.parse(createdAt);
  return Number.isNaN(parsed) ? 0 : parsed;
}

/**
 * Both steps, for the callers that always want both.
 *
 * Takes the replies without their `depth`, computes it, and returns them
 * ordered and stamped — which is the whole of what a route does with these two
 * functions.
 */
export function buildThread<T extends Threadable>(
  replies: readonly T[],
  rootUri: string,
): (T & { depth: number })[] {
  const depths = assignDepths(replies, rootUri);
  return orderThread(
    replies.map((reply) => ({ ...reply, depth: depths.get(reply.uri) ?? 0 })),
    rootUri,
  );
}
