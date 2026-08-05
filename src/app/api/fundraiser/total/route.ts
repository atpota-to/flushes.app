/**
 * The fundraiser's total, from GoFundMe Pro if it will answer and from the
 * published record if it will not.
 *
 * The live read is the point of this route: the figure on this site is the
 * figure on the charity's page, with nobody transcribing anything. See
 * FUNDRAISER_API_URL in lib/fundraiser for what that endpoint is and why it is
 * treated as something that can vanish.
 *
 * The record is the floor under it. Two failures put us there — the endpoint
 * being unreachable, and the endpoint answering with something this app cannot
 * read — and neither should reach a visitor as anything other than a slightly
 * older number.
 *
 * The record is also read on the way past, not only when the live read fails,
 * because it holds one thing the live endpoint does not have: the goals this
 * campaign declared before the current one. GoFundMe Pro reports the goal in
 * force today, so without this the day the goal is raised is the day the goal
 * that was met stops existing. Both reads go out together and the live figures
 * still win outright — see `withPastGoals` in lib/fundraiser, which moves the
 * history across and touches neither number.
 *
 * Absent, unreachable and malformed all answer 200 with `total: null` at the
 * end of that chain, because to every caller they mean the same thing: there
 * is no total to show. A 5xx here would be a broken masthead on the home page
 * over a decoration, and the bar already knows how to render "we do not know".
 *
 * Both reads are one request each, at most once per cache window for the whole
 * site. Nothing here runs per visitor, which is the only polite way to read
 * somebody else's endpoint — and the second read is our own PDS, which is the
 * one of the two we are entitled to lean on.
 */

import { NextResponse } from 'next/server';
import { getRecord } from '@/lib/pds';
import {
  ADMIN_DID,
  FUNDRAISER_API_URL,
  FUNDRAISER_RKEY,
  parseFundraiserRecord,
  parseLiveFundraiser,
  recordToTotal,
  withPastGoals,
  type FundraiserRecord,
  type FundraiserTotal,
} from '@/lib/fundraiser';
import { FUNDRAISER_NSID } from '@/lib/oauth/scopes';

/**
 * Rendered per request, and cached at the CDN by the headers below.
 *
 * NOT `export const revalidate = 300`, which is what this had first and which
 * is subtly wrong here. That asks Next to prerender the route at build time and
 * refresh it on a timer — but the live read below is a `no-store` fetch, which
 * a prerender is not allowed to make, so the build-time attempt threw, the
 * catch swallowed it, and the *baked* answer was the fallback record. The route
 * then served that stale answer until the first revalidation. It looked like it
 * worked, which is the bad kind of wrong.
 *
 * Two caches in series is the other half of it: Next's data cache on the fetch
 * plus this route's own cache means the real age of the figure is the sum of
 * both windows rather than the one number anybody reads here. One cache, at the
 * edge, stated in the headers.
 *
 * It also means `next build` never calls the charity's endpoint.
 */
export const dynamic = 'force-dynamic';

/**
 * Five minutes, matching /api/bluesky/stats.
 *
 * A donation that lands is on this site within five minutes, which is as live
 * as a progress bar has any need to be — and it holds the load on somebody
 * else's server to twelve requests an hour no matter how busy the site is.
 */
const CACHE_CONTROL = 'public, s-maxage=300, stale-while-revalidate=900';

/**
 * A shorter window for an answer we had to fall back for.
 *
 * Falling back means the live endpoint just failed, and a failure is usually a
 * blip. Caching that outcome for the full five minutes would hold the older
 * figure in front of everybody long after the endpoint recovered.
 */
const FALLBACK_CACHE_CONTROL = 'public, s-maxage=60, stale-while-revalidate=300';

/** Neither source may hold a page view open. */
const TIMEOUT_MS = 5_000;

/** GoFundMe Pro's own figure, or null for any reason at all. */
async function readLive(): Promise<FundraiserTotal | null> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), TIMEOUT_MS);

  try {
    const res = await fetch(FUNDRAISER_API_URL, {
      signal: controller.signal,
      headers: { accept: 'application/json' },
      // This route does its own caching, above. Left to itself Next would also
      // cache the fetch, and two caches in series means the effective age of
      // the figure is the sum of both windows rather than the one declared.
      cache: 'no-store',
    });
    if (!res.ok) return null;
    return parseLiveFundraiser(await res.json());
  } catch (error) {
    // An abort, a socket error, a body that is not JSON. All the same answer.
    console.error('Fundraiser: live read failed, falling back to the record:', error);
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

/**
 * The hand-published record, or null.
 *
 * Returns the record rather than a total, because the two things this route
 * wants from it are wanted on different paths: the figures only when the live
 * read failed, the goal history always.
 */
async function readRecord(): Promise<FundraiserRecord | null> {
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
    // response that is not shaped like one; `parseFundraiserRecord` returns
    // null for a body that is.
    return parseFundraiserRecord(record?.value);
  } catch (error) {
    console.error('Fundraiser: record read failed:', error);
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

export async function GET() {
  // Together rather than in sequence. The live read is the slow one — somebody
  // else's server, five second ceiling — and running our own PDS read after it
  // would add its latency to a page load for a list of old goals.
  const [live, record] = await Promise.all([readLive(), readRecord()]);

  // The live figures win whole; the record contributes only the goal history,
  // which is the one thing the live endpoint does not carry. A record that is
  // missing or unreadable simply means no marks on the track.
  if (live !== null) {
    return NextResponse.json(
      { total: withPastGoals(live, record?.pastGoalsUsd ?? []) },
      { headers: { 'Cache-Control': CACHE_CONTROL } },
    );
  }

  return NextResponse.json(
    { total: record === null ? null : recordToTotal(record) },
    { headers: { 'Cache-Control': FALLBACK_CACHE_CONTROL } },
  );
}
