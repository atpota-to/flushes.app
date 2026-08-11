/**
 * How often one account may flush.
 *
 * A client-side courtesy, not an enforcement point — writes go straight to the
 * author's own PDS and this app is not in that path, so anyone who wants to
 * post more can. What it is for is the ordinary case: a stuck button, a double
 * submit, or somebody discovering the compose box is fun. Real enforcement
 * belongs at ingest, and is noted as such in TODO.md.
 *
 * Extracted from the feed page because the counting rule has a subtlety that
 * cost a bug, and a rule with a subtlety should have a test rather than a
 * comment. See `flushWaitMs` for what it was.
 */

import type { FlushEntry } from './types/flush';

/** This many flushes inside RATE_LIMIT_WINDOW_MS. */
export const RATE_LIMIT_MAX = 2;

export const RATE_LIMIT_WINDOW_MS = 30 * 60 * 1000;

/**
 * How long until `did` may flush again, in ms. 0 means "go ahead".
 *
 * `lists` are the row collections the caller holds, which on the feed is the
 * optimistic list and the server's. **They overlap, and that is the whole
 * reason this de-dupes by uri.**
 *
 * One flush lives in both for a while: the compose box puts it in the pending
 * list, then the same record arrives down Jetstream and is inserted into the
 * server list, and only a feed refetch prunes the optimistic copy. With a live
 * socket that window is the rest of the session. Counted naively, a single
 * flush filled a two-flush allowance by itself and the next attempt was
 * refused for half an hour. It never looked wrong, because the list de-dupes
 * by uri before rendering — the row appeared once and the limiter saw two.
 *
 * `now` is injected so this is testable without a clock.
 */
export function flushWaitMs(
  lists: readonly (readonly FlushEntry[])[],
  did: string | null | undefined,
  now: number,
): number {
  if (!did) return 0;

  const seen = new Set<string>();
  const recent: number[] = [];

  for (const list of lists) {
    for (const entry of list) {
      if (entry.authorDid !== did) continue;
      if (seen.has(entry.uri)) continue;
      seen.add(entry.uri);

      const time = new Date(entry.createdAt).getTime();
      // A record whose createdAt does not parse tells us nothing about when it
      // was written, and counting it as the epoch would put it outside every
      // window anyway. Skipped explicitly rather than by accident.
      if (!Number.isFinite(time)) continue;
      if (time <= now - RATE_LIMIT_WINDOW_MS) continue;
      recent.push(time);
    }
  }

  if (recent.length < RATE_LIMIT_MAX) return 0;

  recent.sort((a, b) => a - b);
  // The oldest flush still inside the window is the one that has to age out
  // before a slot frees up.
  const blocking = recent[recent.length - RATE_LIMIT_MAX];
  return Math.max(0, blocking + RATE_LIMIT_WINDOW_MS - now);
}
