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
 * it either. So `containsBannedWords` drops the reply outright and
 * `sanitizeText` scrubs what survives, exactly as `/api/bluesky/feed-simple`
 * does for flush text. Removing either call publishes unfiltered strangers'
 * text on the site.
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
import { containsBannedWords, sanitizeText } from '@/lib/content-filter';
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
  if (limit === null) return badRequest(`limit must be between 1 and ${MAX_LIMIT}`);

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
    const replies: HydratedReply[] = raws
      .map((reply) => ({
        ...reply,
        authorHandle: handles.get(reply.authorDid) ?? null,
        depth: depths.get(reply.uri) ?? 0,
      }))
      // Depth first, then oldest first inside each depth, so the ordering is
      // stable across requests even though hydration finishes in whatever
      // order strangers' servers happen to answer.
      .sort((a, b) => a.depth - b.depth || timeValue(a.createdAt) - timeValue(b.createdAt));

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
  // for the thread than a reply that was never there.
  if (containsBannedWords(trimmed)) return null;

  const raw: RawReply = {
    uri,
    cid,
    authorDid,
    text: sanitizeText(trimmed),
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
 * limit. Orphans render at the top rather than vanishing.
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
 * Sortable time. One live flush claims a `created_at` in year 1 AD, so a
 * timestamp from a repo is not assumed to parse; an unparseable one sorts to
 * the front rather than poisoning the comparator with NaN.
 */
function timeValue(createdAt: string): number {
  const parsed = Date.parse(createdAt);
  return Number.isNaN(parsed) ? 0 : parsed;
}

/** Null means the caller sent something that isn't a usable limit. */
function parseLimit(raw: string | null): number | null {
  if (raw === null) return DEFAULT_LIMIT;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 1 || value > MAX_LIMIT) return null;
  return value;
}

function badRequest(error: string) {
  return NextResponse.json({ error }, { status: 400, headers: { 'Cache-Control': 'no-store' } });
}
