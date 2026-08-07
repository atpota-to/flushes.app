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
 * moderation policy, which is a frequently-edited read-side artefact — so
 * `moderateText` drops the reply outright at the hide tier and asterisks what
 * survives, exactly as `/api/bluesky/feed-simple` does for flush text. Removing
 * that call publishes unfiltered strangers' text on the site.
 *
 * Times are `sort_at`, the commit time. Backdating is not honoured for
 * interactions: a reply is a response to something, and there is no reading in
 * which it happened before the thing it answers.
 *
 * `replies` comes back in reading order — pre-order depth-first, each reply
 * immediately followed by its own subtree — so a client can render the array as
 * it stands, indenting by `depth`, and get a correct thread. It must not
 * re-sort; see `lib/thread-order.ts`, which holds that logic and the reasoning
 * behind every part of it. It used to live here, and moved out when the
 * feedback board needed the identical two passes for `app.userinput.reply`.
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
import { moderateText } from '@/lib/content-filter';
import { isAllowedEmoji } from '@/lib/flush-emoji';
import { flushIndex, REPLIES_TABLE, REPLY_COLUMNS, type ReplyRow } from '@/lib/flush-index';
import { FLUSHING_NSID } from '@/lib/oauth/scopes';
import { isAllowedReactionEmoji } from '@/lib/reaction-emoji';
import { buildThread } from '@/lib/thread-order';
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

  const replies = buildThread(raws, rootUri);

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

  // The gate, and the same two tiers the feed applies: hate speech and spam
  // return null and the reply is dropped, ordinary profanity comes back
  // asterisked and renders.
  const moderated = moderateText(trimmed);
  if (moderated === null) return null;

  const reply: PreDepth = {
    uri: row.uri,
    cid: row.cid,
    authorDid: row.did,
    authorHandle: row.handle && row.handle !== 'unknown' ? row.handle : null,
    text: moderated,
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
