/**
 * The pure half of the interaction layer.
 *
 * Reactions and replies are rendered by three surfaces — the home feed, a
 * profile, and a flush's own permalink — and every one of them had its own copy
 * of the four things below. `depthOf` and `insertReply` were byte-identical
 * across all three; `safeCount` differed from itself only in where the line
 * wrapped. The comment on the permalink's `insertReply` said it was duplicated
 * rather than shared "because the two pages hold their threads differently",
 * which is true of the thread *state* and was never true of these: they take
 * arguments and return values and touch nothing else.
 *
 * The stateful half lives next door in `useFlushInteractions`. It is split out
 * because this half is testable without a renderer, and the ordering rule in
 * `insertReply` is the kind of thing that should be pinned by a test rather
 * than by three copies agreeing with each other.
 */

import type { HydratedReply } from './types/interactions';

/**
 * How many flush URIs one interaction/ordinal request may carry.
 *
 * Both batch routes cap at 25. They do NOT take the same parameter, and there
 * is no wrapper hiding that: `/api/flush/interactions` wants `uri` REPEATED,
 * `/api/flushes/ordinals` wants a single comma-separated `uris`. See
 * `loadBatch` in `useFlushInteractions`, where the two URLSearchParams are
 * built side by side.
 */
export const BATCH_URIS = 25;

/**
 * How long the queue of unasked URIs is allowed to fill before it is drained.
 *
 * The first page arrives in one setState, so it drains as a single batch. Live
 * Jetstream rows arrive one at a time, and asking per arrival would be exactly
 * the request-per-row shape the batch routes exist to prevent — under a busy
 * firehose that is several requests a second. A third of a second of coalescing
 * turns a burst into one call and is imperceptible for a count that is
 * ornamental until it lands.
 */
export const BATCH_DELAY_MS = 300;

/** Anything off the wire can be absent, negative or NaN; a count cannot. */
export function safeCount(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
    ? Math.floor(value)
    : 0;
}

/** Anything off the wire can be absent, negative or NaN; a depth cannot. */
export function depthOf(reply: HydratedReply): number {
  const raw = reply.depth;
  return typeof raw === 'number' && Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : 0;
}

/**
 * Put a reply written this session where the server would eventually put it.
 *
 * `/api/flush/replies` returns the thread in pre-order — every reply
 * immediately followed by its own subtree — and `ReplyThread` renders that
 * order as it stands. Appending a locally-written reply to the end of the array
 * would be right for a top-level reply and wrong for a nested one, which would
 * land at the bottom of the thread indented under a stranger. So it goes in
 * directly after its parent's subtree: walk forward from the parent while the
 * rows are deeper than it, and insert at the first row that is not.
 *
 * A reply whose parent is not in the list is appended. That is the top-level
 * case — the parent is the flush itself, which is not a row here — and also the
 * only sane answer for a thread that has been truncated above the parent.
 */
export function insertReply(
  list: readonly HydratedReply[],
  reply: HydratedReply,
): HydratedReply[] {
  const parentIndex = list.findIndex((row) => row.uri === reply.parentUri);
  if (parentIndex === -1) return [...list, reply];

  const parentDepth = depthOf(list[parentIndex]);
  let at = parentIndex + 1;
  while (at < list.length && depthOf(list[at]) > parentDepth) at += 1;

  return [...list.slice(0, at), reply, ...list.slice(at)];
}
