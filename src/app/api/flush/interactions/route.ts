/**
 * Batch interaction counts for a page of flushes.
 *
 * The feed needs "3 reactions, 1 reply" under every row without issuing a
 * request per row — that pattern is how `/api/bluesky/stats` grew into ~1,500
 * outbound requests per page view before the audit. So this route takes up to
 * 25 flush URIs at once and the feed calls it once per page.
 *
 * Those 25 used to cost 75 outbound requests to Constellation — three per
 * flush, each able to fail independently, which is why the response had to
 * model a per-URI "we could not answer" as *absence from the map*. They now
 * cost one call to `get_flush_interaction_counts()`, which answers the whole
 * page from our own index in a single round trip.
 *
 * The absence encoding is kept anyway. It costs nothing, the client already
 * reads it, and it is still the honest shape: a URI we return no counts for is
 * one we know nothing about, which is different from one nobody has touched.
 *
 * `indexAvailable` now means "the query ran" rather than "Constellation
 * answered" — false is a database we could not reach, so an empty map is an
 * outage rather than a page of untouched flushes.
 */

import { NextRequest, NextResponse } from 'next/server';
import { flushIndex } from '@/lib/flush-index';
import { FLUSHING_NSID } from '@/lib/oauth/scopes';
import { isAllowedReactionEmoji } from '@/lib/reaction-emoji';
import { parseAtUri } from '@/lib/types/flush';
import type { InteractionCounts } from '@/lib/types/interactions';

// No `export const revalidate`. It was here and it was dead: this handler
// reads search params, which opts the route out of static generation, so
// there is nothing for a revalidation timer to refresh. The cache tier that
// actually applies is CACHE_CONTROL below. Same trap as
// `api/fundraiser/total`, where the rationale is written out at length.
const MAX_URIS = 25;
const CACHE_CONTROL = 'public, s-maxage=30, stale-while-revalidate=300';

/** One row of get_flush_interaction_counts(). */
interface CountRow {
  uri: string;
  reactions: number;
  reactors: number;
  replies: number;
  thread_replies: number;
  by_emoji: { emoji: string; count: number }[] | null;
}

export async function GET(request: NextRequest) {
  const uris = request.nextUrl.searchParams.getAll('uri');

  if (uris.length === 0) return badRequest('At least one uri is required');
  if (uris.length > MAX_URIS) return badRequest(`At most ${MAX_URIS} uris per request`);
  for (const uri of uris) {
    const parsed = parseAtUri(uri);
    if (!parsed || parsed.collection !== FLUSHING_NSID) {
      return badRequest('Each uri must be an at:// uri for a flush');
    }
  }

  // Callers repeat themselves — the feed's optimistic echo can put the same
  // flush in the list twice — and the SQL would then return it twice.
  const unique = Array.from(new Set(uris));

  const supabase = flushIndex();
  if (!supabase) return unavailable();

  const { data, error } = await supabase.rpc('get_flush_interaction_counts', {
    flush_uris: unique,
  });

  if (error) {
    console.error('interaction counts failed:', error.message);
    return unavailable();
  }

  const interactions: Record<string, InteractionCounts> = {};
  for (const row of (data ?? []) as CountRow[]) {
    interactions[row.uri] = {
      reactions: row.reactions ?? 0,
      reactors: row.reactors ?? 0,
      replies: row.replies ?? 0,
      // The per-emoji tally is free here — it comes back in the same row — so
      // unlike the Constellation version, which would have needed every
      // reaction record hydrated from its author's PDS to produce it, a feed
      // row can have it. Filtered to the palette we render, matching
      // /api/flush/reactions, so a stranger's unrecognised emoji does not
      // appear in a count the list will not show.
      byEmoji: (row.by_emoji ?? []).filter((entry) => isAllowedReactionEmoji(entry.emoji)),
    };
  }

  return NextResponse.json(
    { interactions, indexAvailable: true },
    { headers: { 'Cache-Control': CACHE_CONTROL } },
  );
}

/**
 * The contracted shape with nothing in it. `no-store` because caching an
 * outage at the CDN for five minutes would outlive the outage.
 */
function unavailable() {
  return NextResponse.json(
    { interactions: {}, indexAvailable: false },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}

function badRequest(error: string) {
  return NextResponse.json({ error }, { status: 400, headers: { 'Cache-Control': 'no-store' } });
}
