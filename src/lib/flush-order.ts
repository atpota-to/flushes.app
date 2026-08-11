/**
 * What "newest" means, for a feed that is reverse chronological.
 *
 * The feed used to order on `id DESC` — insertion order, which equals
 * chronological order only while ingest is strictly live. It is not: a replay
 * after a consumer restart, a backfill, or an author writing records with
 * backdated `createdAt` all insert rows whose id says "newest" and whose
 * timestamp says otherwise. Four such rows landed on 2026-08-04 and put two of
 * the previous evening's flushes above that morning's.
 *
 * The server orders on `flushing_records.sort_at`, maintained by a trigger
 * (`sql/add_flushing_chronological_feed.sql` in the anisota repo). This module
 * is the same rule for the rows that have no database row yet — a flush
 * arriving over Jetstream, or one this tab has just written and is showing
 * optimistically. Both need placing in a list that is already sorted, and
 * prepending them blindly is how the old feed got this wrong in the first
 * place.
 */

import type { FlushEntry } from './types/flush';

/**
 * `createdAt` is client-declared — the lexicon says so in as many words — and
 * one live row claims 0001-01-01. This mirrors `public.flushing_sort_at()`
 * exactly; the two must agree or a flush changes position the moment it stops
 * being a live arrival and becomes a row.
 *
 * **Backdating is allowed, up to a week.** Writing a flush this morning meant
 * to have happened last night keeps the date it asked for and the feed position
 * that goes with it. Dating one to 2019 does not — substituting the reference
 * time there is what stops a flush claiming a place in a history it was not
 * part of.
 *
 * The two directions are asymmetric on purpose. The past is believed for seven
 * days; beyond that the claim is either backdating past what the product allows
 * or outright nonsense (`0001-01-01`, epoch zero from a null date, a dead clock
 * battery). The future is never believed at all: it is always wrong, and it is
 * the only direction that can be abused, since a flush dated 2099 would pin
 * itself to the top permanently.
 *
 * `seenAtMs` stands in for the server's `committed_at` — when the record
 * entered the network. For a live Jetstream arrival those are the same moment
 * to within a second, which is the only case this function is asked about.
 */
const BACKDATE_LIMIT_MS = 7 * 24 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

export function flushSortTime(createdAt: string | null | undefined, seenAtMs: number): number {
  if (typeof createdAt !== 'string' || !createdAt) return seenAtMs;
  const ms = Date.parse(createdAt);
  if (Number.isNaN(ms)) return seenAtMs;
  // Backdated past the allowance, or nonsense.
  if (ms < seenAtMs - BACKDATE_LIMIT_MS) return seenAtMs;
  // A day of slack absorbs ordinary clock skew.
  if (ms > seenAtMs + DAY_MS) return seenAtMs;
  return ms;
}

/**
 * The sort key for one entry.
 *
 * A row that came from the API carries `sortAt` — the value the database
 * actually ordered by — and that is used verbatim, because recomputing it here
 * would get old rows wrong: their reference point is when *they* were indexed,
 * which the client does not know. An entry without it was created moments ago
 * in this tab, so `now` is that reference point and the fallback is exact.
 */
export function entrySortTime(entry: FlushEntry, nowMs: number): number {
  if (entry.sortAt) {
    const ms = Date.parse(entry.sortAt);
    if (!Number.isNaN(ms)) return ms;
  }
  return flushSortTime(entry.createdAt, nowMs);
}

/**
 * Place an entry in an already-sorted list, newest first.
 *
 * Returns a new array; the caller is a React state updater. A flush that is
 * genuinely new lands at the front, which is the common case and what the old
 * unconditional prepend got right. One written with a backdated timestamp
 * lands where it belongs instead of jumping the queue.
 */
export function insertByRecency(
  list: FlushEntry[],
  entry: FlushEntry,
  nowMs: number = Date.now(),
): FlushEntry[] {
  const at = entrySortTime(entry, nowMs);
  const index = list.findIndex((existing) => entrySortTime(existing, nowMs) < at);
  if (index === -1) return [...list, entry];
  return [...list.slice(0, index), entry, ...list.slice(index)];
}

/**
 * Fold a freshly-fetched page into a list the reader has already paged through.
 *
 * Union by uri, placed by the same rule a live arrival gets. This is the
 * reconnect catch-up: the socket carries no cursor, so a tab that was hidden
 * comes back with a hole only HTTP can fill — but the refetch returns page one,
 * and installing that as the list threw away every page below it. A hundred
 * rows became twenty under the reader's thumb.
 *
 * Deliberately a loop rather than `incoming.reduce(insertByRecency, current)`:
 * reduce passes the index as the third argument, `insertByRecency` reads its
 * third argument as `nowMs`, and every row after the first would then be placed
 * against a clock reading a few milliseconds after the epoch. It typechecks,
 * which is what makes it worth a named function and a test.
 */
export function mergeByRecency(
  current: readonly FlushEntry[],
  incoming: readonly FlushEntry[],
  nowMs: number = Date.now(),
): FlushEntry[] {
  const held = new Set(current.map((entry) => entry.uri));
  const fresh = incoming.filter((entry) => !held.has(entry.uri));
  if (fresh.length === 0) return current as FlushEntry[];

  let next = current as FlushEntry[];
  for (const entry of fresh) next = insertByRecency(next, entry, nowMs);
  return next;
}
