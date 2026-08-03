/**
 * The whole reply thread under one flush.
 *
 * Constellation is queried on `.reply.root.uri` rather than
 * `.reply.parent.uri`, so a single backlink query returns every reply at every
 * depth — the same trick Bluesky's own thread view uses. Depth is then
 * reconstructed here by following each reply's `parent` back towards the root.
 *
 * **This route is the only content gate on replies.** A reply is arbitrary
 * text written by an arbitrary person into their own repository; nothing
 * between them and this response validates it, and nothing downstream filters
 * it either. So `moderateText` drops the reply outright when it hits the hide
 * tier and asterisks what survives, exactly as `/api/bluesky/feed-simple` does
 * for flush text. Removing that call publishes unfiltered strangers' text on
 * the site.
 *
 * `replies` comes back in reading order — pre-order depth-first, each reply
 * immediately followed by its own subtree — so a client can render the array as
 * it stands, indenting by `depth`, and get a correct thread. It must not
 * re-sort; see `orderThread`.
 *
 * `total` is Constellation's count for the thread, so it can exceed
 * `replies.length`: replies we filtered, replies past the limit and replies
 * whose PDS did not answer inside the budget are all counted there.
 *
 * `indexAvailable` is false when Constellation could not be reached at all. It
 * exists because an empty thread and an unreadable index must not look the same
 * to a client holding an optimistic copy of a reply it just posted — but the
 * discriminator is a field rather than a 5xx, so that the response is the shape
 * the contract promises whatever happened, and a client reads one boolean
 * instead of branching on status codes. `/api/flush/reactions` and
 * `/api/flush/interactions` carry the same field with the same meaning.
 */

import { NextRequest, NextResponse } from 'next/server';
import { collectLinks, REPLY_ROOT_PATH } from '@/lib/constellation';
import { moderateText } from '@/lib/content-filter';
import { isAllowedEmoji } from '@/lib/flush-emoji';
import { FLUSHING_NSID, REPLY_NSID } from '@/lib/oauth/scopes';
import { getRecord, isRecord, mapWithConcurrency, resolveDidToHandleCached } from '@/lib/pds';
import { isAllowedReactionEmoji } from '@/lib/reaction-emoji';
import { parseAtUri } from '@/lib/types/flush';
import type { HydratedReply } from '@/lib/types/interactions';

export const dynamic = 'force-dynamic';

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 100;

/** Same discipline as /api/flush/reactions: bounded fan-out, one shared budget. */
const CONCURRENCY = 8;
const HYDRATION_BUDGET_MS = 5000;
const LISTING_BUDGET_MS = 5000;

/**
 * The reply lexicon caps text at 1000 characters, but a lexicon is a promise
 * the writer makes, not a rule the reader can rely on. Truncate before
 * filtering so a megabyte of text costs a slice rather than a regex pass.
 */
const MAX_TEXT_LENGTH = 1000;

const CACHE_CONTROL = 'public, s-maxage=15, stale-while-revalidate=60';

/** A hydrated reply before it knows its author's handle or its place in the tree. */
type RawReply = Omit<HydratedReply, 'authorHandle' | 'depth'>;

export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;

  const rootUri = params.get('uri');
  if (!rootUri) return badRequest('uri is required');

  const parsed = parseAtUri(rootUri);
  if (!parsed || parsed.collection !== FLUSHING_NSID) {
    return badRequest('uri must be an at:// uri for a flush');
  }

  const limit = parseLimit(params.get('limit'));

  const listing = new AbortController();
  const listingTimer = setTimeout(() => listing.abort(), LISTING_BUDGET_MS);
  let links;
  try {
    links = await collectLinks(rootUri, REPLY_NSID, REPLY_ROOT_PATH, limit, listing.signal);
  } finally {
    clearTimeout(listingTimer);
  }

  // The contracted shape, with `indexAvailable: false` carrying the one thing
  // an empty list cannot: that we did not learn the thread is empty, we failed
  // to ask. `no-store` because caching an outage at the CDN for 15s would
  // outlive the outage.
  if (!links) {
    return NextResponse.json(
      { replies: [], total: 0, indexAvailable: false },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const budget = new AbortController();
  const budgetTimer = setTimeout(() => budget.abort(), HYDRATION_BUDGET_MS);

  try {
    // Grouped by repo so one author's several replies cost one PDS lookup.
    const byDid = new Map<string, string[]>();
    for (const link of links.linkingRecords) {
      const rkeys = byDid.get(link.did);
      if (rkeys) rkeys.push(link.rkey);
      else byDid.set(link.did, [link.rkey]);
    }

    const perAuthor = await mapWithConcurrency(
      Array.from(byDid.entries()),
      CONCURRENCY,
      async ([did, rkeys]) => {
        const found: RawReply[] = [];
        for (const rkey of rkeys) {
          if (budget.signal.aborted) break;
          const record = await getRecord(did, REPLY_NSID, rkey, budget.signal);
          if (!record) continue;
          const reply = toRawReply(rootUri, did, record.uri, record.cid, record.value);
          if (reply) found.push(reply);
        }
        return found.length > 0 ? found : null;
      },
    );

    const raws = perAuthor.flat();

    const authorDids = Array.from(new Set(raws.map((reply) => reply.authorDid)));
    const handles = new Map(
      await mapWithConcurrency(
        authorDids,
        CONCURRENCY,
        async (did): Promise<[string, string | null] | null> => {
          if (budget.signal.aborted) return null;
          return [did, await resolveDidToHandleCached(did, budget.signal)];
        },
      ),
    );

    const depths = assignDepths(raws, rootUri);
    const replies = orderThread(
      raws.map((reply) => ({
        ...reply,
        authorHandle: handles.get(reply.authorDid) ?? null,
        depth: depths.get(reply.uri) ?? 0,
      })),
      rootUri,
    );

    return NextResponse.json(
      { replies, total: links.total, indexAvailable: true },
      { headers: { 'Cache-Control': CACHE_CONTROL } },
    );
  } finally {
    clearTimeout(budgetTimer);
  }
}

/**
 * Narrow one repo's record into a reply, applying the content filter, or drop
 * it entirely.
 *
 * `reply.root.uri` is re-checked against the flush we asked about: Constellation
 * matched on it, but the record itself is the authority for what it claims to
 * be replying to, and this is the only place the two can be compared.
 */
function toRawReply(
  rootUri: string,
  authorDid: string,
  uri: string,
  cid: string,
  value: unknown,
): RawReply | null {
  if (!isRecord(value)) return null;

  const reply = value.reply;
  if (!isRecord(reply)) return null;

  const root = reply.root;
  const parent = reply.parent;
  if (!isRecord(root) || root.uri !== rootUri) return null;
  if (!isRecord(parent) || typeof parent.uri !== 'string' || !parseAtUri(parent.uri)) return null;

  const { createdAt } = value;
  if (typeof createdAt !== 'string' || !createdAt) return null;

  if (typeof value.text !== 'string') return null;
  const trimmed = value.text.slice(0, MAX_TEXT_LENGTH).trim();
  if (!trimmed) return null;

  // The gate. Dropping the whole reply rather than blanking its text is the
  // same call the feed makes: a reply that is nothing but asterisks is worse
  // for the thread than a reply that was never there. Hate speech and spam
  // return null here; ordinary profanity comes back asterisked and renders.
  const moderated = moderateText(trimmed);
  if (moderated === null) return null;

  const raw: RawReply = {
    uri,
    cid,
    authorDid,
    text: moderated,
    rootUri,
    parentUri: parent.uri,
    createdAt,
  };

  // Optional, and only from a palette we already render elsewhere. The lexicon
  // allows any single grapheme, but this is a stranger's string landing in our
  // UI, so an unrecognised one is dropped rather than passed through.
  const { emoji } = value;
  if (typeof emoji === 'string' && (isAllowedEmoji(emoji) || isAllowedReactionEmoji(emoji))) {
    raw.emoji = emoji;
  }

  return raw;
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
function assignDepths(replies: RawReply[], rootUri: string): Map<string, number> {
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
 * depth 0 like real top-level replies but are held back to the end, in
 * createdAt order, so the top of the thread is the replies that genuinely
 * answer the flush.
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
  // response stable across requests: hydration finishes in whatever order
  // strangers' servers answer in.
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
 * Sortable time. One live flush claims a `created_at` in year 1 AD, so a
 * timestamp from a repo is not assumed to parse; an unparseable one sorts to
 * the front rather than poisoning the comparator with NaN.
 */
function timeValue(createdAt: string): number {
  const parsed = Date.parse(createdAt);
  return Number.isNaN(parsed) ? 0 : parsed;
}

/**
 * Clamp rather than reject.
 *
 * `limit` is a hint about how much of a thread to render, and the contract
 * describes it as "default 50, max 100" — the language of a bound, not of a
 * validation rule. Rejecting `?limit=500` with a 400 turned a client asking for
 * too much into a thread that would not load at all, which is a worse answer
 * than the 100 replies it was going to get anyway. A missing, blank or
 * unparseable value falls back to the default; a number out of range is pulled
 * to the nearest bound. The 400s that remain on this route are for `uri`, where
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
