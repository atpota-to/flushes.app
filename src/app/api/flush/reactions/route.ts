/**
 * Every reaction on one flush.
 *
 * This used to be two steps against other people's servers: Constellation for
 * *which* records point at the flush — it stores backlinks, not bodies — then
 * one PDS round trip per reactor to find out which emoji each carries. Eight
 * requests in flight, a five-second budget for the lot, and a reactor whose PDS
 * was down simply disappeared from the list.
 *
 * The consumer now indexes `im.flushing.reaction` directly, so it is one query
 * on `(subject_uri, sort_at)`. The author's handle is denormalised onto the row
 * by the consumer, which removes the handle-resolution pass as well.
 *
 * `total` still comes from a count over the whole set rather than from the
 * returned list, so it can exceed `reactions.length`: records past the limit
 * and records dropped for carrying an emoji outside the palette are counted
 * there and absent here. That is intentional and unchanged — the count is the
 * truthful one, the list is the one we can vouch for.
 *
 * Ordering and the reported `createdAt` are `sort_at`, the commit time.
 * Backdating is not honoured for interactions: a reaction is a response to
 * something, and there is no reading in which it happened first.
 *
 * `indexAvailable` now means "the query ran" rather than "Constellation
 * answered". Its job is the same — it stops an empty list being read as
 * "nobody reacted" and overwriting a reaction the user just made optimistically.
 */

import { NextRequest, NextResponse } from 'next/server';
import { flushIndex, REACTION_COLUMNS, REACTIONS_TABLE, type ReactionRow } from '@/lib/flush-index';
import { FLUSHING_NSID } from '@/lib/oauth/scopes';
import { isAllowedReactionEmoji } from '@/lib/reaction-emoji';
import { parseAtUri } from '@/lib/types/flush';
import type { HydratedReaction } from '@/lib/types/interactions';

export const dynamic = 'force-dynamic';

const DEFAULT_LIMIT = 100;
const MAX_LIMIT = 200;

/**
 * Short enough that a reaction shows up for everyone else within seconds of
 * being written, long enough that a popular flush is not re-queried per viewer.
 */
const CACHE_CONTROL = 'public, s-maxage=15, stale-while-revalidate=60';

export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;

  const uri = params.get('uri');
  if (!uri) return badRequest('uri is required');

  const parsed = parseAtUri(uri);
  if (!parsed || parsed.collection !== FLUSHING_NSID) {
    return badRequest('uri must be an at:// uri for a flush');
  }

  const limit = parseLimit(params.get('limit'));

  const supabase = flushIndex();
  if (!supabase) return unavailable();

  // `count: 'exact'` gets the true total in the same round trip as the page,
  // which is what lets `total` stay honest while the list is capped.
  const { data, count, error } = await supabase
    .from(REACTIONS_TABLE)
    .select(REACTION_COLUMNS, { count: 'exact' })
    .eq('subject_uri', uri)
    .order('sort_at', { ascending: false })
    .limit(limit);

  if (error) {
    console.error('reactions query failed:', error.message);
    return unavailable();
  }

  const reactions: HydratedReaction[] = ((data ?? []) as unknown as ReactionRow[])
    // A stranger's string landing in our UI. The lexicon allows any single
    // grapheme; we render a palette, and an unrecognised one is dropped rather
    // than passed through.
    .filter((row) => isAllowedReactionEmoji(row.emoji))
    .map((row) => ({
      uri: row.uri,
      authorDid: row.did,
      // The consumer writes 'unknown' when it could not resolve one. Null is
      // the honest value for the client, which renders the DID instead.
      authorHandle: row.handle && row.handle !== 'unknown' ? row.handle : null,
      emoji: row.emoji,
      subjectUri: row.subject_uri,
      createdAt: row.sort_at,
    }));

  return NextResponse.json(
    { reactions, byEmoji: tallyEmoji(reactions), total: count ?? reactions.length, indexAvailable: true },
    { headers: { 'Cache-Control': CACHE_CONTROL } },
  );
}

/** Descending by count, then by emoji so equal counts don't shuffle per request. */
function tallyEmoji(reactions: HydratedReaction[]): { emoji: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const reaction of reactions) {
    counts.set(reaction.emoji, (counts.get(reaction.emoji) ?? 0) + 1);
  }
  return Array.from(counts, ([emoji, count]) => ({ emoji, count })).sort(
    (a, b) => b.count - a.count || a.emoji.localeCompare(b.emoji),
  );
}

function unavailable() {
  return NextResponse.json(
    { reactions: [], byEmoji: [], total: 0, indexAvailable: false },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}

/**
 * Clamp rather than reject.
 *
 * `limit` is a hint about how many reactions to return, and the contract
 * describes it as "default 100, max 200" — the language of a bound, not of a
 * validation rule. Rejecting `?limit=1000` with a 400 turns a client asking for
 * too much into a reaction list that will not load at all. `uri` still 400s,
 * because there is no sensible substitute for a target we cannot use.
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
