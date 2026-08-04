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
 * **Backdating is respected.** Someone importing their own history, or writing
 * a flush this morning meant to have happened last night, keeps the date they
 * asked for. Substituting "now" for a deliberate backdate would not merely lose
 * the date — it would promote the flush to the top of the feed, the one thing a
 * backdated flush must never do.
 *
 * The two directions are asymmetric on purpose. The past is believed down to a
 * floor that exists to catch nonsense rather than age — `0001-01-01`, epoch
 * zero from a null date, a dead clock battery — and 2020 is comfortably before
 * any AT Protocol record could exist. The future is never believed: it is
 * always wrong, and it is the only direction that can be abused, since a flush
 * dated 2099 would pin itself to the top permanently.
 */
const EARLIEST_MS = Date.UTC(2020, 0, 1);
const DAY_MS = 24 * 60 * 60 * 1000;

export function flushSortTime(createdAt: string | null | undefined, seenAtMs: number): number {
  if (typeof createdAt !== 'string' || !createdAt) return seenAtMs;
  const ms = Date.parse(createdAt);
  if (Number.isNaN(ms)) return seenAtMs;
  // Nonsense, not merely old.
  if (ms < EARLIEST_MS) return seenAtMs;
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
