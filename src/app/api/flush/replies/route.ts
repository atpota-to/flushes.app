/**
 * The whole reply thread under one flush.
 *
 * The query is on `root_uri`, not `parent_uri`, so a single read returns every
 * reply at every depth — the same trick Bluesky's own thread view uses. Depth
 * is then reconstructed here by following each reply's `parent` back towards
 * the root.
 *
 * This used to be a Constellation listing followed by one `getRecord` per
 * author against strangers' PDSes, eight in flight, inside a five-second budget
 * that silently truncated a busy thread and dropped anyone whose server was
 * slow. The consumer now indexes `im.flushing.reply` directly, so it is one
 * indexed query, and the author handle is denormalised onto the row.
 *
 * **This route is still the only content gate on replies.** A reply is
 * arbitrary text written by an arbitrary person into their own repository. The
 * consumer validates the record's *shape* — it deliberately does not carry the
 * banned-word list, which is a long, frequently-edited read-side artefact — so
 * `containsBannedWords` drops the reply outright and `sanitizeText` scrubs what
 * survives, exactly as `/api/bluesky/feed-simple` does for flush text. Removing
 * either call publishes unfiltered strangers' text on the site.
 *
 * Times are `sort_at`, the commit time. Backdating is not honoured for
 * interactions: a reply is a response to something, and there is no reading in
 * which it happened before the thing it answers.
 *
 * `replies` comes back in reading order — pre-order depth-first, each reply
 * immediately followed by its own subtree — so a client can render the array as
 * it stands, indenting by `depth`, and get a correct thread. It must not
 * re-sort; see `orderThread`.
 *
 * `total` is the count over the whole thread, so it can exceed
 * `replies.length`: replies we filtered and replies past the limit are both
 * counted there.
 *
 * `indexAvailable` now means "the query ran" rather than "Constellation
 * answered". Its job is the same — an empty thread and an unreadable index must
 * not look alike to a client holding an optimistic copy of a reply it just
 * posted.
 */

import { NextRequest, NextResponse } from 'next/server';
import { containsBannedWords, sanitizeText } from '@/lib/content-filter';
import { isAllowedEmoji } from '@/lib/flush-emoji';
import { flushIndex, REPLIES_TABLE, REPLY_COLUMNS, type ReplyRow } from '@/lib/flush-index';
import { FLUSHING_NSID } from '@/lib/oauth/scopes';
import { isAllowedReactionEmoji } from '@/lib/reaction-emoji';
import { parseAtUri } from '@/lib/types/flush';
import type { HydratedReply } from '@/lib/types/interactions';

export const dynamic = 'force-dynamic';

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 100;

/**
 * The reply lexicon caps text at 1000 characters and the consumer enforces that
 * at ingest, but a lexicon is a promise the writer makes, not a rule the reader
 * can rely on — and rows indexed before that validator existed were never
 * checked. Truncate before filtering so a megabyte of text costs a slice rather
 * than a regex pass.
 */
const MAX_TEXT_LENGTH = 1000;

const CACHE_CONTROL = 'public, s-maxage=15, stale-while-revalidate=60';

/** A reply before it knows its place in the tree. */
type PreDepth = Omit<HydratedReply, 'depth'>;

export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;

  const rootUri = params.get('uri');
  if (!rootUri) return badRequest('uri is required');

  const parsed = parseAtUri(rootUri);
  if (!parsed || parsed.collection !== FLUSHING_NSID) {
    return badRequest('uri must be an at:// uri for a flush');
  }

  const limit = parseLimit(params.get('limit'));

  const supabase = flushIndex();
  if (!supabase) return unavailable();

  // Oldest first: a thread reads forwards, and taking the *first* N of a long
  // thread keeps a coherent top rather than a disconnected tail whose parents
  // are all missing.
  const { data, count, error } = await supabase
    .from(REPLIES_TABLE)
    .select(REPLY_COLUMNS, { count: 'exact' })
    .eq('root_uri', rootUri)
    .order('sort_at', { ascending: true })
    .limit(limit);

  if (error) {
    console.error('replies query failed:', error.message);
    return unavailable();
  }

  const raws = ((data ?? []) as unknown as ReplyRow[])
    .map((row) => toReply(rootUri, row))
    .filter((reply): reply is PreDepth => reply !== null);

  const depths = assignDepths(raws, rootUri);
  const replies = orderThread(
    raws.map((reply) => ({ ...reply, depth: depths.get(reply.uri) ?? 0 })),
    rootUri,
  );

  return NextResponse.json(
    { replies, total: count ?? replies.length, indexAvailable: true },
    { headers: { 'Cache-Control': CACHE_CONTROL } },
  );
}

/**
 * Narrow one indexed row into a reply, applying the content filter, or drop it.
 *
 * `root_uri` is re-checked against the flush we asked about. The query already
 * matched on it, so this can only fail if the index is inconsistent with
 * itself — but the check is free and the alternative is rendering a reply under
 * a flush it was not written for.
 */
function toReply(rootUri: string, row: ReplyRow): PreDepth | null {
  if (row.root_uri !== rootUri) return null;
  if (!row.parent_uri || !parseAtUri(row.parent_uri)) return null;
  if (typeof row.text !== 'string') return null;

  const trimmed = row.text.slice(0, MAX_TEXT_LENGTH).trim();
  if (!trimmed) return null;

  // The gate. Dropping the whole reply rather than blanking its text is the
  // same call the feed makes: a reply that is nothing but asterisks is worse
  // for the thread than a reply that was never there.
  if (containsBannedWords(trimmed)) return null;

  const reply: PreDepth = {
    uri: row.uri,
    cid: row.cid,
    authorDid: row.did,
    authorHandle: row.handle && row.handle !== 'unknown' ? row.handle : null,
    text: sanitizeText(trimmed),
    rootUri,
    parentUri: row.parent_uri,
    createdAt: row.sort_at,
  };

  // Optional, and only from a palette we already render elsewhere. The lexicon
  // allows any single grapheme, but this is a stranger's string landing in our
  // UI, so an unrecognised one is dropped rather than passed through.
  if (row.emoji && (isAllowedEmoji(row.emoji) || isAllowedReactionEmoji(row.emoji))) {
    reply.emoji = row.emoji;
  }

  return reply;
}

/**
 * Work out how deep in the thread each reply sits.
 *
 * A reply is at depth 0 when its parent is the flush itself, or when its
 * parent is not in this page at all — deleted, filtered out, or past the
 * limit. Orphans render unindented rather than vanishing — `orderThread` then
 * places them after the replies that really do answer the flush.
 *
 * The rest is one relaxation pass per level: each pass places the replies
 * whose parent already has a depth. A chain of N replies needs at most N
 * passes, so anything still unplaced when the loop ends is in a parent cycle
 * (A's parent is B, B's parent is A — trivial to write into a repo, and the
 * reason this is not a recursive walk). Those fall back to depth 0 through the
 * lookup at the call site.
 */
function assignDepths(replies: PreDepth[], rootUri: string): Map<string, number> {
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
 * The previous ordering was depth-major — every depth 0, then every depth 1 —
 * which the `depth` field alone cannot rescue. A component doing the obvious
 * `replies.map(...)` with an indent per depth rendered every nested reply below
 * the entire flat block of top-level ones, so a reply appeared several screens
 * from the thing it was replying to and the indentation pointed at whichever
 * reply happened to be above it. Emitting the array in tree order makes that
 * naive render correct, which is the render every client will write.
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
 * flush.
 */
function orderThread(replies: HydratedReply[], rootUri: string): HydratedReply[] {
  const byUri = new Map(replies.map((reply) => [reply.uri, reply]));
  const children = new Map<string, HydratedReply[]>();
  const topLevel: HydratedReply[] = [];
  const orphans: HydratedReply[] = [];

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

  const oldestFirst = (a: HydratedReply, b: HydratedReply) =>
    timeValue(a.createdAt) - timeValue(b.createdAt);

  // Sorting every sibling list, rather than the flat array, is what makes the
  // response stable across requests.
  topLevel.sort(oldestFirst);
  orphans.sort(oldestFirst);
  for (const siblings of children.values()) siblings.sort(oldestFirst);

  const ordered: HydratedReply[] = [];
  const emitted = new Set<string>();

  const walk = (reply: HydratedReply): void => {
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
 * Sortable time. These are commit times from our own index rather than
 * strangers' claims, so they parse — but a comparator that returns NaN
 * corrupts the whole sort, and defaulting to 0 costs nothing.
 */
function timeValue(createdAt: string): number {
  const parsed = Date.parse(createdAt);
  return Number.isNaN(parsed) ? 0 : parsed;
}

function unavailable() {
  return NextResponse.json(
    { replies: [], total: 0, indexAvailable: false },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}

/**
 * Clamp rather than reject.
 *
 * `limit` is a hint about how much of a thread to render, and the contract
 * describes it as "default 50, max 100" — the language of a bound, not of a
 * validation rule. Rejecting `?limit=500` with a 400 turns a client asking for
 * too much into a thread that will not load at all. `uri` still 400s, because
 * there is no sensible substitute for a value we cannot use.
 */
function parseLimit(raw: string | null): number {
  if (raw === null || raw.trim() === '') return DEFAULT_LIMIT;
  const value = Number(raw);
  if (!Number.isFinite(value)) return DEFAULT_LIMIT;
  return Math.min(Math.max(Math.floor(value), 1), MAX_LIMIT);
}

function badRequest(error: string) {
  return NextResponse.json({ error }, { status: 400, headers: { 'Cache-Control': 'no-store' } });
}
