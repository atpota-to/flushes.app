/**
 * Constellation and Slingshot: the two microcosm services the feedback board
 * is built on.
 *
 * Between them they replace the app view Flushes would otherwise have to run
 * for `app.userinput.*`. The board's records live in the repos of whoever wrote
 * them — the same arrangement as flushes, replies and reactions — but unlike
 * those there is no consumer of ours mirroring them into a table, and there
 * should not be: this is somebody else's lexicon, shared with userinput.app,
 * and the right way to read a shared collection is a shared index.
 *
 *   **Constellation** (constellation.microcosm.blue) walks every record on the
 *   firehose and indexes every link it finds by target, collection and JSON
 *   path. It answers "which discussions point at this space" and "how many
 *   distinct accounts upvoted this discussion" for a lexicon it has never heard
 *   of, because it indexes links rather than schemas.
 *
 *   **Slingshot** (slingshot.microcosm.blue) is a firehose-fed record cache. It
 *   answers `com.atproto.repo.getRecord` for any repo on the network from one
 *   host, so hydrating a page of 25 discussions by 25 different authors is 25
 *   requests to one server that expects them, rather than 25 requests to 25
 *   strangers' personal servers that do not.
 *
 * Neither is authoritative and both are treated as caches. Every record body
 * that comes back is `unknown` and is checked by `lib/userinput.ts`; every
 * count is a number this app prints and never a number it makes a decision on.
 * An outage is reported as an outage — see `indexAvailable` in the routes — and
 * never as an empty board.
 *
 * ## Why this file is a tenth the size of lib/pds.ts
 *
 * `lib/pds.ts` is long because the host it talks to is chosen by a DID document
 * written by whoever controls the DID, so every address has to be re-derived
 * and re-checked before a request goes out. Here there are exactly two hosts,
 * both constants in this file, and no caller anywhere can influence which host
 * is contacted — only the query string. So there is no address safety section,
 * because there is no address to make safe.
 *
 * What survives from that file is the two habits worth keeping regardless:
 * `redirect: 'manual'`, because following a redirect means requesting an
 * address nothing checked, and `cache: 'no-store'`, because Next's patched
 * fetch caches by default and a cached backlink listing would pin a board to
 * whatever it looked like at build time. Freshness for callers is a
 * `Cache-Control` header on the route, where it is visible.
 */

/**
 * Server-only. Not for a security reason — these are public unauthenticated
 * APIs and a browser could call them directly — but because the module-level
 * cache below is only useful when it is shared, and in a browser tab it is a
 * per-tab map that can never be evicted usefully. The same `typeof window`
 * idiom `lib/pds.ts` and `lib/flush-index.ts` use to state the same constraint.
 */
if (typeof window !== 'undefined') {
  throw new Error('src/lib/microcosm.ts is server-only and must not be imported by client code');
}

const CONSTELLATION = 'https://constellation.microcosm.blue';
const SLINGSHOT = 'https://slingshot.microcosm.blue';

/**
 * Who is asking.
 *
 * Constellation's own documentation asks for this: "If you want to be nice, put
 * your project name and bsky username (or email) in your user-agent header for
 * api requests." These are free services run on donated hardware, and being
 * identifiable is the least this app can do for a query volume it did not have
 * to build an index to serve.
 */
const USER_AGENT = 'flushes.app (https://flushes.app; @dame.is)';

/**
 * How long any one outbound request gets.
 *
 * Shorter than the route budgets that wrap it, so a single slow upstream
 * degrades one count rather than timing out the whole board. The routes stack
 * these behind a bounded concurrency, so the worst case for a page is the
 * budget times the number of batches, not times the number of requests.
 */
const REQUEST_TIMEOUT_MS = 4000;

/* -------------------------------------------------------------------------
 * Fetch plumbing
 * ---------------------------------------------------------------------- */

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/**
 * GET some JSON from one of the two hosts above, or null.
 *
 * Null covers every failure, and that is deliberate here where `lib/pds.ts`
 * distinguishes five: that file caches its answers and had to be able to tell
 * "there is no such DID" from "we could not ask", because remembering the
 * second as the first poisoned a cache for ten minutes. Nothing here is cached
 * on a failure — the space lookup caches positives only — so a caller has
 * nothing it could do differently with the reason, and the routes report the
 * distinction that does matter (did the whole query run) from one level up.
 *
 * The caller's signal and this function's own timeout are both honoured;
 * whichever fires first aborts the request.
 */
async function getJson(url: string, signal: AbortSignal): Promise<unknown> {
  const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
  // Not AbortSignal.any(): that landed in Node 20.3 and this project's engines
  // floor is 20.19, so it is available — but a listener pair is two lines and
  // works everywhere, and this is the kind of dependency that is annoying to
  // discover from a production stack trace.
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (signal.aborted || timeout.aborted) controller.abort();
  signal.addEventListener('abort', abort, { once: true });
  timeout.addEventListener('abort', abort, { once: true });

  try {
    const response = await fetch(url, {
      signal: controller.signal,
      cache: 'no-store',
      redirect: 'manual',
      headers: { accept: 'application/json', 'user-agent': USER_AGENT },
    });

    if (!response.ok || response.redirected || response.type === 'opaqueredirect') {
      // undici holds the socket out of its pool until the body is consumed or
      // cancelled, so a response we have decided not to read still has to be
      // let go of — see `discardBody` in lib/pds.ts for the measurement.
      void response.body?.cancel().catch(() => {});
      // A 404 from Slingshot is the ordinary "no such record" and is not worth
      // a line; anything else is a service this app depends on saying no.
      if (response.status !== 404) {
        console.warn(`[microcosm] ${response.status} from ${url}`);
      }
      return null;
    }

    return await response.json();
  } catch (error) {
    console.warn(
      `[microcosm] request failed: ${url}`,
      error instanceof Error ? error.message : error,
    );
    return null;
  } finally {
    signal.removeEventListener('abort', abort);
    timeout.removeEventListener('abort', abort);
  }
}

/**
 * Run `task` over every item, at most `limit` at a time.
 *
 * The board needs one hydration and one count request per discussion, and
 * firing 50 of each at once is both rude to a donated server and slower than it
 * looks once the connection pool is the bottleneck. Results come back in input
 * order regardless of completion order, so a caller can zip them against the
 * list it passed in.
 *
 * A task that throws resolves to null rather than rejecting the batch: one
 * unreadable discussion should cost that row, not the page.
 */
export async function mapWithConcurrency<T, R>(
  items: readonly T[],
  limit: number,
  task: (item: T, index: number) => Promise<R>,
): Promise<(R | null)[]> {
  const results = new Array<R | null>(items.length).fill(null);
  let next = 0;

  const worker = async (): Promise<void> => {
    for (;;) {
      const index = next;
      next += 1;
      if (index >= items.length) return;
      try {
        results[index] = await task(items[index], index);
      } catch (error) {
        console.warn('[microcosm] task failed:', error instanceof Error ? error.message : error);
      }
    }
  };

  await Promise.all(
    Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, worker),
  );
  return results;
}

/* -------------------------------------------------------------------------
 * Constellation
 * ---------------------------------------------------------------------- */

/**
 * One record that links to something, as Constellation reports it.
 *
 * Note what is *not* here: the record's contents. Constellation indexes links,
 * not bodies, so this is a pointer and hydration is a separate errand — which
 * is the division of labour the two services are for.
 */
export interface Backlink {
  did: string;
  collection: string;
  rkey: string;
}

export interface BacklinkPage {
  links: Backlink[];
  /** Every link Constellation holds for this target, not just this page. */
  total: number;
  /** Absent on the last page. */
  cursor?: string;
}

/**
 * Which records link to `subject` through `source`.
 *
 * `source` is Constellation's own `collection:path` spelling — `app.userinput.
 * discussion:space.uri` means "records in app.userinput.discussion whose
 * `space.uri` field points here". The path has no leading dot in this
 * parameter, and does have one in the keys `linkCounts` returns; that
 * inconsistency is upstream's and is why `LINK_PATHS` below exists in one
 * spelling and `countPath` translates.
 *
 * Newest first by default, which is what a board wants and is also what
 * Constellation does with `reverse` unset: links are indexed in firehose order
 * and returned from the end.
 *
 * `did` narrows the answer to links written by particular accounts. That is the
 * whole of how this app reads moderation: a `hide` record is only a hide if the
 * board's owner wrote it, and asking Constellation for "hides on this space by
 * this DID" is one request that cannot return somebody else's opinion.
 */
export async function getBacklinks(
  subject: string,
  source: string,
  opts: { limit?: number; cursor?: string; dids?: readonly string[] },
  signal: AbortSignal,
): Promise<BacklinkPage | null> {
  const url = new URL(`${CONSTELLATION}/xrpc/blue.microcosm.links.getBacklinks`);
  url.searchParams.set('subject', subject);
  url.searchParams.set('source', source);
  url.searchParams.set('limit', String(Math.max(1, Math.min(100, opts.limit ?? 100))));
  if (opts.cursor) url.searchParams.set('cursor', opts.cursor);
  for (const did of opts.dids ?? []) url.searchParams.append('did', did);

  const body = await getJson(url.toString(), signal);
  if (!isObject(body) || !Array.isArray(body.records)) return null;

  const links: Backlink[] = [];
  for (const entry of body.records) {
    if (!isObject(entry)) continue;
    if (typeof entry.did !== 'string' || !entry.did) continue;
    if (typeof entry.collection !== 'string' || !entry.collection) continue;
    if (typeof entry.rkey !== 'string' || !entry.rkey) continue;
    links.push({ did: entry.did, collection: entry.collection, rkey: entry.rkey });
  }

  return {
    links,
    total: typeof body.total === 'number' ? body.total : links.length,
    // A cursor that is not a string is no cursor. Handing one back that the
    // index cannot read restarts the walk from the top, which for a caller in a
    // loop is not a lost page but an endless one.
    ...(typeof body.cursor === 'string' && body.cursor ? { cursor: body.cursor } : {}),
  };
}

/**
 * Every count Constellation holds for one target, in one request.
 *
 * `/links/all` answers with the whole shape — `{collection: {path: {records,
 * distinct_dids}}}` — for every collection that links to the target. For a
 * discussion that is upvotes, downvotes, replies and statuses together, which
 * is why the board asks this once per discussion instead of asking four
 * separate count endpoints. Four round trips became one, and the response is
 * small enough that the unasked-for entries cost nothing.
 */
export type LinkCounts = Map<string, { records: number; distinctDids: number }>;

/** The key `linkCounts` files a count under: Constellation's own dotted path. */
function countKey(collection: string, path: string): string {
  return `${collection}:.${path}`;
}

export async function linkCounts(target: string, signal: AbortSignal): Promise<LinkCounts | null> {
  const url = new URL(`${CONSTELLATION}/links/all`);
  url.searchParams.set('target', target);

  const body = await getJson(url.toString(), signal);
  if (!isObject(body) || !isObject(body.links)) return null;

  const counts: LinkCounts = new Map();
  for (const [collection, paths] of Object.entries(body.links)) {
    if (!isObject(paths)) continue;
    for (const [path, value] of Object.entries(paths)) {
      if (!isObject(value)) continue;
      const records = typeof value.records === 'number' ? value.records : 0;
      const distinctDids = typeof value.distinct_dids === 'number' ? value.distinct_dids : records;
      // `path` already carries its leading dot here; countKey adds one, so the
      // stored key is built from the parts rather than from the raw string.
      counts.set(`${collection}:${path}`, { records, distinctDids });
    }
  }
  return counts;
}

/**
 * How many distinct accounts linked to a target through one collection and path.
 *
 * Distinct accounts rather than records, everywhere a vote is counted. The
 * lexicon's rkey rule already makes a second vote from the same account
 * overwrite the first (see `VOTE_RKEY_RULE`), so the two numbers agree for
 * anything written by a well-behaved client — and this is not a well-behaved
 * network. Counting accounts means a repo full of hand-written upvotes at
 * different rkeys is worth one vote, which is what it is.
 */
export function distinctDids(
  counts: LinkCounts | null,
  collection: string,
  path: string,
): number {
  return counts?.get(countKey(collection, path))?.distinctDids ?? 0;
}

/** Records rather than accounts, for the things where each one is its own item. */
export function linkRecords(
  counts: LinkCounts | null,
  collection: string,
  path: string,
): number {
  return counts?.get(countKey(collection, path))?.records ?? 0;
}

/* -------------------------------------------------------------------------
 * Slingshot
 * ---------------------------------------------------------------------- */

/** What `com.atproto.repo.getRecord` returns, with the body left unopened. */
export interface CachedRecord {
  uri: string;
  cid: string;
  /**
   * The record body as its author's repo stores it. `unknown` on purpose:
   * nothing enforces a lexicon on the way out of a PDS, and Slingshot is a
   * cache of what the firehose carried rather than a validator. Narrow it with
   * `lib/userinput.ts` and drop whatever does not fit.
   */
  value: unknown;
}

/**
 * Read one record from anywhere on the network, through Slingshot's cache.
 *
 * Null for a record that is not there, a cache that could not answer, or a body
 * that is not shaped like a getRecord response. A deleted record reads as null
 * quickly — Slingshot watches the firehose for deletions, which is the property
 * that matters most on a board where somebody who withdraws a suggestion should
 * see it leave.
 *
 * Unauthenticated, and there is nothing to authenticate: repo records are
 * world-readable and no token from this app is ever involved in reading one.
 */
export async function getCachedRecord(
  repo: string,
  collection: string,
  rkey: string,
  signal: AbortSignal,
): Promise<CachedRecord | null> {
  const url = new URL(`${SLINGSHOT}/xrpc/com.atproto.repo.getRecord`);
  url.searchParams.set('repo', repo);
  url.searchParams.set('collection', collection);
  url.searchParams.set('rkey', rkey);

  const body = await getJson(url.toString(), signal);
  if (!isObject(body)) return null;
  if (typeof body.uri !== 'string' || typeof body.cid !== 'string') return null;
  if (body.value === undefined) return null;

  return { uri: body.uri, cid: body.cid, value: body.value };
}

/** `getCachedRecord` for a list of pointers, hydrated `limit` at a time. */
export async function hydrate(
  links: readonly Backlink[],
  limit: number,
  signal: AbortSignal,
): Promise<(CachedRecord | null)[]> {
  return mapWithConcurrency(links, limit, (link) =>
    getCachedRecord(link.did, link.collection, link.rkey, signal),
  );
}
