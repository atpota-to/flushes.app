/**
 * Batch interaction counts for a page of flushes.
 *
 * The feed needs "3 reactions, 1 reply" under every row without issuing a
 * request per row — that pattern is how `/api/bluesky/stats` grew into ~1,500
 * outbound requests per page view before the audit. So this route takes up to
 * 25 flush URIs at once and the feed calls it once per page.
 *
 * Counts come from Constellation, which lags the firehose by seconds. That
 * lag is why this route only ever *reports*: it never tells the client that a
 * write failed, and the UI keeps its own optimistic state on top of whatever
 * lands here.
 *
 * A URI missing from the response is not "zero" — it means Constellation
 * could not answer for it. `InteractionCounts` has nowhere to put "unknown",
 * so absence is the encoding, and the client renders nothing rather than a
 * confident zero.
 *
 * `indexAvailable` is the coarser version of the same statement, and is here so
 * that all three interaction routes answer "is the backlink index readable?"
 * the same way: false means not one of the requested URIs could be answered, so
 * the empty map is an outage rather than a page of flushes nobody has touched.
 * It is false only in that all-or-nothing case — with it true, an individual
 * URI can still be absent, and absence still means unknown.
 */

import { NextRequest, NextResponse } from 'next/server';
import { countDistinctDids, countLinks, REACTION_SUBJECT_PATH, REPLY_PARENT_PATH } from '@/lib/constellation';
import { FLUSHING_NSID, REACTION_NSID, REPLY_NSID } from '@/lib/oauth/scopes';
import { parseAtUri } from '@/lib/types/flush';
import type { InteractionCounts } from '@/lib/types/interactions';

export const revalidate = 30;

const MAX_URIS = 25;
const CACHE_CONTROL = 'public, s-maxage=30, stale-while-revalidate=300';

export async function GET(request: NextRequest) {
  const uris = request.nextUrl.searchParams.getAll('uri');

  if (uris.length === 0) {
    return badRequest('At least one uri is required');
  }
  if (uris.length > MAX_URIS) {
    return badRequest(`At most ${MAX_URIS} uris per request`);
  }
  for (const uri of uris) {
    const parsed = parseAtUri(uri);
    if (!parsed || parsed.collection !== FLUSHING_NSID) {
      // Being strict here is not politeness. Every value in this list becomes
      // the `target` of an outbound request, so the route accepts one shape of
      // string and nothing else.
      return badRequest('Each uri must be an at:// uri for a flush');
    }
  }

  // Callers repeat themselves — the feed's optimistic echo can put the same
  // flush in the list twice — and each duplicate would triple the fan-out.
  const unique = Array.from(new Set(uris));

  // Don't let a slow index hold the invocation open past the point where the
  // client has given up on it.
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);

  try {
    const settled = await Promise.all(
      unique.map(async (uri): Promise<[string, InteractionCounts] | null> => {
        const [reactions, reactors, replies] = await Promise.all([
          countLinks(uri, REACTION_NSID, REACTION_SUBJECT_PATH, controller.signal),
          countDistinctDids(uri, REACTION_NSID, REACTION_SUBJECT_PATH, controller.signal),
          countLinks(uri, REPLY_NSID, REPLY_PARENT_PATH, controller.signal),
        ]);

        // Every count failed: we know nothing about this flush, so say nothing
        // about it rather than claiming zeros.
        if (reactions === null && reactors === null && replies === null) return null;

        return [
          uri,
          {
            reactions: reactions ?? 0,
            // When only the distinct-DID query failed, the closest true answer
            // is the record count: most people react once. Falling back to 0
            // would render "5 reactions from 0 people".
            reactors: reactors ?? reactions ?? 0,
            replies: replies ?? 0,
            // Per-emoji tallies need every reaction record hydrated from its
            // author's PDS, which is what /api/flush/reactions is for. A feed
            // row does not pay that cost.
            byEmoji: [],
          },
        ];
      }),
    );

    const answered = settled.filter((entry): entry is [string, InteractionCounts] => entry !== null);
    const interactions: Record<string, InteractionCounts> = Object.fromEntries(answered);

    // Nothing came back for anything we asked about: that is an unreachable
    // index, not a quiet feed. Don't let the CDN hold that answer for the next
    // five minutes — the outage will almost certainly be over first.
    const indexAvailable = answered.length > 0;

    return NextResponse.json(
      { interactions, indexAvailable },
      { headers: { 'Cache-Control': indexAvailable ? CACHE_CONTROL : 'no-store' } },
    );
  } finally {
    clearTimeout(timeout);
  }
}

function badRequest(error: string) {
  return NextResponse.json({ error }, { status: 400, headers: { 'Cache-Control': 'no-store' } });
}
