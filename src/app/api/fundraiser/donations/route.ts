/**
 * The fundraiser's most recent donations, as feed rows.
 *
 * Sits beside /api/fundraiser/total and is deliberately the same shape: one
 * outbound read, behind a timeout, cached at the edge for the whole site, and
 * answering 200 with an empty list for every failure there is. A donation row
 * is an ornament on the feed — a 5xx here would be a broken home page over one.
 *
 * ==========================================================================
 * This route is the privacy boundary
 * ==========================================================================
 *
 * The upstream donor list carries fields that identify a donor personally.
 * Flushes holds none of them, and the mechanism for that is `projectDonation`
 * in lib/donations, called on the line that reads the response. What this route
 * returns is built from an allowlist of five fields; the rest is never copied,
 * never cached and never logged.
 *
 * Which is why nothing in this file logs a response body, a row, or a donation
 * id, and why the catch below records a reason and a count and nothing else.
 * `console.error(error)` on a fetch failure is usually free; here it is the one
 * line that could put a donor's details into a log aggregator, so the failure
 * paths say what went wrong without quoting what came back.
 *
 * The other half of the boundary is that this route is the only thing in the
 * app that talks to that endpoint. The browser never does — it reads this
 * route — so a donor's details are not merely unrendered, they are never sent
 * to a visitor's machine at all.
 */

import { NextResponse } from 'next/server';
import { moderateText } from '@/lib/content-filter';
import {
  DONATIONS_API_URL,
  MAX_DONATIONS,
  extractHandle,
  projectDonation,
  tidyComment,
  type Donation,
  type ProjectedDonation,
} from '@/lib/donations';
import { mapWithConcurrency, resolveHandleToDid } from '@/lib/pds';

/**
 * Rendered per request and cached by the headers below, never prerendered.
 *
 * The same reasoning as /api/fundraiser/total, where getting this wrong was
 * subtle: `export const revalidate` asks Next to prerender at build time, the
 * `no-store` fetch below is not allowed during a prerender, and the baked answer
 * would have been the empty list — served until the first revalidation. One
 * cache, at the edge, stated in the headers.
 */
export const dynamic = 'force-dynamic';

/**
 * Five minutes, matching the total.
 *
 * The two are read by the same page and should not disagree about how current
 * they are: a donation row appearing three minutes before the bar moves would
 * read as the bar being broken. It also holds this to twelve requests an hour
 * against somebody else's server no matter how busy the site gets, which is the
 * only polite way to read a public endpoint that was not offered to us.
 */
const CACHE_CONTROL = 'public, s-maxage=300, stale-while-revalidate=900';

/** A shorter window for a failure, which is usually a blip. */
const FAILURE_CACHE_CONTROL = 'public, s-maxage=60, stale-while-revalidate=300';

/** Neither the donor list nor the handle resolutions may hold a page view open. */
const TIMEOUT_MS = 5_000;

/**
 * How many handles are resolved at once.
 *
 * Each one is up to two requests to the public AppView, and there are at most
 * MAX_DONATIONS of them behind a five-minute cache, so this is small on purpose
 * — the concurrency is here to keep the route inside its timeout when several
 * donors have signed their comments, not to go fast.
 */
const RESOLVE_CONCURRENCY = 4;

/**
 * Turn one allowlisted donation into the row a reader sees.
 *
 * The order of the three steps matters and is the opposite of the obvious one:
 * moderate first, then look for a handle in what survived.
 *
 * A comment `moderateText` hides outright takes the handle down with it. That
 * is deliberate — the alternative is that somebody writes a slur, signs it, and
 * this app renders their handle beside a donation in the feed with the slur
 * merely omitted. Losing the attribution on a hidden comment costs a real donor
 * an attribution they can get back by asking; keeping it would make the feed
 * the reward for the abuse.
 */
async function toRow(
  donation: ProjectedDonation,
  signal: AbortSignal,
): Promise<Donation> {
  const bare: Donation = {
    id: donation.id,
    amountUsd: donation.amountUsd,
    createdAt: donation.createdAt,
    comment: null,
    handle: null,
  };

  if (donation.rawComment === null) return bare;

  // The same gate every other read path in this app runs: hate and spam are
  // hidden, ordinary profanity comes back asterisked. Donation comments are
  // third-party text arriving from outside the app entirely, which makes them
  // exactly the kind of input the read-side filter exists for.
  const moderated = moderateText(donation.rawComment);
  if (moderated === null) return bare;

  const { handle, rest } = extractHandle(moderated);
  const comment = tidyComment(rest);

  // No handle to check, or a donor who asked not to be named.
  if (handle === null || !donation.mayAttribute) return { ...bare, comment };

  // Resolved so that a handle reaching a reader is at least a real account —
  // it does NOT establish that the donor owns it, which is why the row presents
  // it as something they wrote. See the note in lib/donations.
  const did = await resolveHandleToDid(handle, signal).catch(() => null);
  return { ...bare, comment, handle: did === null ? null : handle };
}

/** The donor list, projected and moderated, or an empty array for any reason. */
async function readDonations(): Promise<{ donations: Donation[]; ok: boolean }> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), TIMEOUT_MS);

  try {
    const res = await fetch(DONATIONS_API_URL, {
      signal: controller.signal,
      headers: { accept: 'application/json' },
      // This route does its own caching, above. Left to itself Next would also
      // cache the fetch, and two caches in series means the effective age of a
      // row is the sum of both windows rather than the one declared.
      cache: 'no-store',
    });
    if (!res.ok) {
      console.error(`Donations: upstream answered ${res.status}.`);
      return { donations: [], ok: false };
    }

    const body: unknown = await res.json();
    const rows =
      typeof body === 'object' && body !== null && Array.isArray((body as { data?: unknown }).data)
        ? ((body as { data: unknown[] }).data)
        : null;
    if (rows === null) {
      console.error('Donations: upstream response was not a paginated list.');
      return { donations: [], ok: false };
    }

    // The allowlist, applied here and nowhere else. Everything after this line
    // is working with five fields per donation; the upstream rows are not held
    // past this expression.
    const projected = rows
      .slice(0, MAX_DONATIONS)
      .map(projectDonation)
      .filter((row): row is NonNullable<typeof row> => row !== null);

    const donations = await mapWithConcurrency(projected, RESOLVE_CONCURRENCY, (row) =>
      toRow(row, controller.signal),
    );

    return { donations, ok: true };
  } catch (error) {
    // An abort, a socket error, a body that is not JSON. Deliberately reported
    // by class rather than by contents: see the note at the top of the file.
    const reason = error instanceof Error ? error.name : 'unknown';
    console.error(`Donations: read failed (${reason}); serving no rows.`);
    return { donations: [], ok: false };
  } finally {
    clearTimeout(timeout);
  }
}

export async function GET() {
  const { donations, ok } = await readDonations();
  return NextResponse.json(
    { donations },
    { headers: { 'Cache-Control': ok ? CACHE_CONTROL : FAILURE_CACHE_CONTROL } },
  );
}
