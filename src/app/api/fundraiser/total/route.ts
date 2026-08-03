/**
 * The fundraiser's published total.
 *
 * One unauthenticated `com.atproto.repo.getRecord` against one repo — the site
 * account's, named by DID in lib/fundraiser — returning whatever figures that
 * record currently holds. The whole point of this route is that the number can
 * change without a deploy: /admin writes the record, this reads it, and the
 * masthead bar, /donate and /stats all show it.
 *
 * Why a route at all, when the record is world-readable and the browser could
 * fetch it directly: reaching a PDS from the browser means resolving a DID
 * document first, so it is two cross-origin round trips per visitor and it is
 * subject to whatever CORS the account's PDS happens to allow. Doing it here
 * means one same-origin request, the resolution cached in `lib/pds`, and the
 * answer cached at the CDN for everybody.
 *
 * Absent, unreadable and malformed all answer the same way — 200 with
 * `total: null` — because to every caller they mean the same thing: there is
 * no total to show. A 5xx here would be a broken masthead on the home page over
 * a decoration, and the bar already knows how to render "we do not know".
 */

import { NextResponse } from 'next/server';
import { getRecord } from '@/lib/pds';
import { ADMIN_DID, FUNDRAISER_RKEY, parseFundraiserTotal } from '@/lib/fundraiser';
import { FUNDRAISER_NSID } from '@/lib/oauth/scopes';

/**
 * Five minutes, matching /api/bluesky/stats.
 *
 * The figure behind this is transcribed by a person every few days, so a
 * five-minute window is invisible to readers and turns a busy hour into a
 * handful of requests at somebody else's PDS. It is also the delay /admin
 * warns about after a save — see the note there.
 */
export const revalidate = 300;

const CACHE_CONTROL = 'public, s-maxage=300, stale-while-revalidate=900';

/** A PDS that never answers must not hold a page view open. */
const TIMEOUT_MS = 5_000;

export async function GET() {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), TIMEOUT_MS);

  try {
    const record = await getRecord(
      ADMIN_DID,
      FUNDRAISER_NSID,
      FUNDRAISER_RKEY,
      controller.signal,
    );
    // `getRecord` returns null for a missing record, an unreachable PDS or a
    // response that is not shaped like one; `parseFundraiserTotal` returns null
    // for a body that is. Neither is an error worth reporting to a visitor.
    const total = parseFundraiserTotal(record?.value);

    return NextResponse.json(
      { total },
      { headers: { 'Cache-Control': CACHE_CONTROL } },
    );
  } catch (error) {
    // Only a thrown fetch — an abort, a socket error — reaches here.
    console.error('Failed to read the fundraiser total:', error);
    return NextResponse.json(
      { total: null },
      // Deliberately not cached: a network blip should not pin "no total" in
      // front of every visitor for the next five minutes.
      { headers: { 'Cache-Control': 'no-store' } },
    );
  } finally {
    clearTimeout(timeout);
  }
}
