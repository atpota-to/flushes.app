/**
 * A read-only client for Constellation, the AT Protocol backlink index.
 *
 * Flushes reads its own flushes out of Supabase, mirrored there by a firehose
 * consumer maintained outside this repo. When the two new collections —
 * `im.flushing.reaction` and `im.flushing.reply` — shipped, that ingest carried
 * only `im.flushing.right.now` and was not ours to change, so what we needed
 * was the inverse question: *given this flush, which records in the world point
 * at it?* That is exactly what a backlink index answers, and Constellation
 * (https://constellation.microcosm.blue) answers it for the whole network
 * without us running an indexer.
 *
 * The consumer now indexes both collections, so this module is no longer the
 * only way to answer that question — see TODO.md, "Serve replies and reactions
 * from our own index". It stays useful regardless: our index only knows what it
 * saw, and Constellation is the check on what it missed while it was down.
 *
 * Three things follow from that arrangement and are worth stating plainly:
 *
 *  1. Constellation lags the firehose by seconds. A count of zero moments
 *     after a write is normal. Never treat zero as evidence that a write
 *     failed — the UI holds optimistic state instead.
 *  2. Zero and "unavailable" are different answers and this module keeps them
 *     apart. Constellation replies `{"total": 0}` with a 200 for a collection
 *     it has never seen, so a genuine zero is a `0`; every failure — non-2xx,
 *     timeout, malformed body — is `null`. Callers render `null` as "we don't
 *     know", not as "nobody reacted".
 *  3. It is a third party. Every function here degrades to `null` rather than
 *     throwing, and every request carries its own 5-second deadline, so a slow
 *     index costs a missing count rather than a hung serverless invocation.
 *
 * The response shapes below were verified against the live service; they are
 * snake_case on the wire and mapped to camelCase here at the boundary.
 */

/**
 * This module is server-only, and nothing else was enforcing that.
 *
 * Constellation sends no CORS headers, so a client component importing this
 * file typechecks, bundles, ships, and then fails in the browser on the first
 * request — as a blocked cross-origin fetch that this module dutifully converts
 * into `null`, i.e. as "the index is down" for that one user, permanently and
 * silently. The `server-only` package is the usual guard, but this build adds
 * no dependencies, so the check is spelled out — the same
 * `typeof window === 'undefined'` idiom `src/lib/api-client.ts` uses to state
 * the opposite constraint. `src/lib/pds.ts` carries the identical guard.
 */
if (typeof window !== 'undefined') {
  throw new Error('src/lib/constellation.ts is server-only and must not be imported by client code');
}

const CONSTELLATION_BASE = 'https://constellation.microcosm.blue';

/** Identifies us in Constellation's logs, so an operator has someone to ask. */
const USER_AGENT = 'flushes.app';

const REQUEST_TIMEOUT_MS = 5000;

/** Constellation's own maximum page size for /links. */
const PAGE_SIZE = 100;

/**
 * A hard stop on how many round trips one `collectLinks` call may spend.
 *
 * Constellation serves *short* pages — a request for 100 comes back with 83,
 * then 80, then 69 — because the index is sharded and a page stops at a shard
 * boundary rather than being topped up. So "pages needed" is not `limit / 100`
 * and the loop has to be bounded by something. In practice the caller's own
 * listing deadline binds long before this does.
 */
const MAX_PAGES = 5;

/**
 * The JSON paths we index on. A path names the field inside the linking record
 * that holds the target URI, so the same collection can be queried two ways.
 */
export const REACTION_SUBJECT_PATH = '.subject.uri';
export const REPLY_PARENT_PATH = '.reply.parent.uri';
export const REPLY_ROOT_PATH = '.reply.root.uri';

/** One record that points at the target, identified well enough to fetch it. */
export interface ConstellationLink {
  did: string;
  collection: string;
  rkey: string;
}

export interface ConstellationLinks {
  /**
   * Everything Constellation has, which can exceed `linkingRecords.length`
   * when the caller asked for fewer.
   */
  total: number;
  linkingRecords: ConstellationLink[];
  /** Opaque paging cursor; null once there is nothing after this page. */
  cursor: string | null;
}

/**
 * Combine the caller's signal with our own deadline.
 *
 * `AbortSignal.any` would do this in one line but it is Node 20.3+ and not in
 * the DOM lib this project compiles against, so the plumbing is explicit.
 * `release` must run in a `finally`: without it the timer keeps the event loop
 * warm and the listener keeps the outer signal referencing a dead controller.
 */
function withDeadline(outer: AbortSignal, timeoutMs: number) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const onAbort = () => controller.abort();

  if (outer.aborted) controller.abort();
  else outer.addEventListener('abort', onAbort, { once: true });

  return {
    signal: controller.signal,
    release() {
      clearTimeout(timer);
      outer.removeEventListener('abort', onAbort);
    },
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/**
 * Let go of a response we have decided not to read.
 *
 * undici holds the socket out of its connection pool until the body is consumed
 * or cancelled, so returning `null` without touching it leaks the connection —
 * measured at 300 refused responses taking a process from 23 open descriptors
 * to 567, none of them reclaimed by a forced GC, because a live socket is not
 * garbage. Constellation is exactly where that bites: a bad deploy on their
 * side turns every one of our reads into a refused response, and the leak turns
 * their outage into our file-descriptor exhaustion. Mirrors `discardBody` in
 * `src/lib/pds.ts`.
 */
function discardBody(res: Response): void {
  void res.body?.cancel().catch(() => {});
}

/**
 * One GET against Constellation. Returns the parsed body, or null for any
 * outcome a caller cannot use.
 *
 * `cache: 'no-store'` keeps Next's patched fetch out of the way: the freshness
 * policy for these reads belongs in the routes' `Cache-Control` headers, where
 * it is visible and where the CDN can act on it, not in an implicit data cache
 * that would pin a count for the lifetime of the deployment.
 *
 * `redirect: 'manual'` matches `fetchJson` in `src/lib/pds.ts` and is here for
 * the same reason, even though this module's origin is a constant rather than
 * something derived from a DID. Under the default `follow`, one `302` from
 * constellation.microcosm.blue — compromised, misconfigured, or DNS-hijacked —
 * is enough to turn a hardcoded origin into a request at an address of
 * somebody else's choosing, and the query string we send carries a caller-
 * supplied at:// URI. The index has no legitimate redirect for us to lose.
 */
async function get(path: string, params: URLSearchParams, outer: AbortSignal): Promise<unknown> {
  const deadline = withDeadline(outer, REQUEST_TIMEOUT_MS);
  try {
    const res = await fetch(`${CONSTELLATION_BASE}${path}?${params.toString()}`, {
      signal: deadline.signal,
      cache: 'no-store',
      redirect: 'manual',
      headers: { accept: 'application/json', 'user-agent': USER_AGENT },
    });
    // Each refusal cancels the body before returning: an unread response still
    // owns a socket, and dropping it on the floor leaks the connection (see
    // `discardBody`).
    if (res.status >= 300 && res.status < 400) {
      discardBody(res);
      return null;
    }
    if (res.type === 'opaqueredirect' || res.redirected) {
      discardBody(res);
      return null;
    }
    if (!res.ok) {
      discardBody(res);
      return null;
    }
    return await res.json();
  } catch {
    return null;
  } finally {
    deadline.release();
  }
}

function linkParams(target: string, collection: string, path: string): URLSearchParams {
  return new URLSearchParams({ target, collection, path });
}

/** Read a `{"total": n}` body, insisting on a finite non-negative integer. */
function totalFrom(body: unknown): number | null {
  if (!isRecord(body)) return null;
  const { total } = body;
  if (typeof total !== 'number' || !Number.isFinite(total) || total < 0) return null;
  return Math.floor(total);
}

/**
 * How many records in `collection` point at `target` through `path`.
 * Null means the index could not answer, which is not the same as zero.
 */
export async function countLinks(
  target: string,
  collection: string,
  path: string,
  signal: AbortSignal,
): Promise<number | null> {
  return totalFrom(await get('/links/count', linkParams(target, collection, path), signal));
}

/**
 * How many *distinct repositories* point at `target`. For reactions this is
 * the number of people, as opposed to the number of reaction records — one
 * person may react with several emoji.
 */
export async function countDistinctDids(
  target: string,
  collection: string,
  path: string,
  signal: AbortSignal,
): Promise<number | null> {
  return totalFrom(
    await get('/links/count/distinct-dids', linkParams(target, collection, path), signal),
  );
}

function parseLinks(body: unknown): ConstellationLinks | null {
  const total = totalFrom(body);
  if (total === null || !isRecord(body)) return null;
  if (!Array.isArray(body.linking_records)) return null;

  const rows: unknown[] = body.linking_records;
  const linkingRecords: ConstellationLink[] = [];
  for (const row of rows) {
    if (!isRecord(row)) continue;
    const { did, collection, rkey } = row;
    if (typeof did !== 'string' || typeof collection !== 'string' || typeof rkey !== 'string') {
      continue;
    }
    if (!did || !collection || !rkey) continue;
    linkingRecords.push({ did, collection, rkey });
  }

  return {
    total,
    linkingRecords,
    cursor: typeof body.cursor === 'string' && body.cursor ? body.cursor : null,
  };
}

/** One page of linking records. `limit` is clamped to Constellation's maximum. */
export async function listLinks(
  target: string,
  collection: string,
  path: string,
  options: { limit?: number; cursor?: string },
  signal: AbortSignal,
): Promise<ConstellationLinks | null> {
  const params = linkParams(target, collection, path);
  params.set('limit', String(Math.min(Math.max(options.limit ?? PAGE_SIZE, 1), PAGE_SIZE)));
  if (options.cursor) params.set('cursor', options.cursor);

  return parseLinks(await get('/links', params, signal));
}

/**
 * Page `/links` until `limit` records are in hand, the cursor runs out, or
 * `MAX_PAGES` requests have been spent.
 *
 * Returns null only when the *first* page failed, because that is the case
 * where we learned nothing at all. If page one succeeded and page two timed
 * out, a short list plus the real `total` is a better answer than an error:
 * the caller can still render what it has, and `total` tells the UI there is
 * more.
 */
export async function collectLinks(
  target: string,
  collection: string,
  path: string,
  limit: number,
  signal: AbortSignal,
): Promise<ConstellationLinks | null> {
  const wanted = Math.max(limit, 1);
  const linkingRecords: ConstellationLink[] = [];
  let total = 0;
  let cursor: string | undefined;

  for (let page = 0; page < MAX_PAGES; page++) {
    if (linkingRecords.length >= wanted) break;

    // Always ask for a whole page rather than only what is still missing.
    // Pages come back short, so asking for the exact remainder near the end
    // means asking for 1 and being handed 0 — a wasted round trip that then
    // looks like the end of the list. Over-fetching a few dozen tiny records
    // and slicing is cheaper than an extra request, and much cheaper than
    // silently returning a short list.
    const result = await listLinks(target, collection, path, { limit: PAGE_SIZE, cursor }, signal);
    if (!result) {
      return page === 0
        ? null
        : { total, linkingRecords: linkingRecords.slice(0, wanted), cursor: cursor ?? null };
    }

    total = result.total;
    linkingRecords.push(...result.linkingRecords);

    // No cursor, or a page that added nothing: either way another request
    // would return the same thing and spin this loop forever.
    if (!result.cursor || result.linkingRecords.length === 0) {
      return { total, linkingRecords: linkingRecords.slice(0, wanted), cursor: null };
    }
    cursor = result.cursor;
  }

  return { total, linkingRecords: linkingRecords.slice(0, wanted), cursor: cursor ?? null };
}
