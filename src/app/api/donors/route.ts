/**
 * Who has been marked as a fundraiser donor.
 *
 * One collection, in one repo, read straight from that repo's PDS: the
 * `im.flushing.donor` records in `ADMIN_DID`, which /admin writes by hand. No
 * database is involved, and that is a decision rather than an omission — see
 * "Why there is no table for this" below.
 *
 * The response is DIDs and nothing else. The records also carry a handle, and
 * it stays in the repo: a handle here would be a second, staler copy of
 * something the feed and the profile page already resolve for themselves, and
 * the only question this route is asked is "does this account have a badge",
 * which a DID answers exactly.
 *
 * ==========================================================================
 * Why there is no table for this
 * ==========================================================================
 *
 * Every other index this app reads — flushes, reactions, replies — is filled by
 * a shared firehose consumer maintained outside this repo, because those
 * collections are written by hundreds of accounts to hundreds of servers and
 * there is no other way to see them all. This collection is written by one
 * account to one server, which is a `listRecords` call. Mirroring it into
 * Postgres would add a copy this repo cannot write, that could only ever be
 * staler than the record it copied, and whose failure mode is a badge on
 * somebody who has since been unmarked. The README's note about the deleted
 * `scripts/firehose-worker.mjs` is the same lesson: ingest that looks like it
 * does something is worse than no ingest.
 *
 * ==========================================================================
 * How it fails
 * ==========================================================================
 *
 * Always 200, with the contracted shape, like the Constellation-backed routes
 * in `/api/flush/*` — and `available` is that same `indexAvailable` flag under
 * a shorter name. An empty list with `available: false` means we could not ask;
 * an empty list with `available: true` means nobody is marked. Both render as
 * no badges, so no caller has to branch on it, but only one of them is worth
 * caching, and the headers below are where that distinction is spent.
 */

import { NextResponse } from 'next/server';
import { listRecords } from '@/lib/pds';
import { ADMIN_DID } from '@/lib/fundraiser';
import { DONOR_MAX_PAGES, DONOR_PAGE_LIMIT, parseDonorRecord } from '@/lib/donors';
import { DONOR_NSID } from '@/lib/oauth/scopes';

/**
 * Rendered per request and cached by the headers below, for the reason
 * `/api/fundraiser/total` spells out at length: a `revalidate` export would ask
 * the build to prerender this, the read underneath is `no-store`, and the
 * answer baked into the build would be the failure path.
 */
export const dynamic = 'force-dynamic';

/**
 * Five minutes, matching the fundraiser total.
 *
 * It is the same event on the other side of both: somebody gave, and this site
 * says so. A badge appearing within five minutes of the record being written is
 * as live as a badge needs to be, and /admin says so on the screen where the
 * waiting happens.
 */
const CACHE_CONTROL = 'public, s-maxage=300, stale-while-revalidate=900';

/** A read that did not finish is not an answer, and must not be held as one. */
const UNAVAILABLE_CACHE_CONTROL = 'no-store';

/** The whole walk, not per page: no page view waits five seconds on this. */
const TIMEOUT_MS = 5_000;

export async function GET() {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), TIMEOUT_MS);

  const dids = new Set<string>();
  let available = false;
  let cursor: string | undefined;

  try {
    for (let page = 0; page < DONOR_MAX_PAGES; page += 1) {
      const result = await listRecords(
        ADMIN_DID,
        DONOR_NSID,
        { limit: DONOR_PAGE_LIMIT, cursor },
        controller.signal,
      );

      // Null is an unreachable PDS or a body that is not a listRecords
      // response. On the first page that is the whole answer; on a later one we
      // keep what we have, because most of the badges are better than none —
      // but the response is still marked incomplete, so it is not cached as if
      // it were the full list.
      if (result === null) break;

      // Only a page we actually read makes the answer an answer.
      available = true;

      for (const record of result.records) {
        const parsed = parseDonorRecord(record.value);
        // A Set, so the same person marked twice — two records, one subject,
        // which /admin refuses to create but nothing stops being written by
        // hand — is one badge rather than a duplicate.
        if (parsed) dids.add(parsed.subject);
      }

      // The end of the collection, which is the only way to finish complete.
      // A cursor that did not move counts as the end too: a PDS that echoes the
      // same one forever would otherwise have this re-read one page ten times
      // and then answer as though the list were truncated. It is the guard
      // `listMyReactions` carries, for the same reason.
      if (!result.cursor || result.cursor === cursor) {
        clearTimeout(timeout);
        return NextResponse.json(
          { dids: [...dids].sort(), available: true },
          { headers: { 'Cache-Control': CACHE_CONTROL } },
        );
      }
      cursor = result.cursor;
    }
  } catch (error) {
    // The timeout firing mid-walk arrives here as an abort. Everything read
    // before it still stands; it is just not the whole list.
    console.error('Donors: reading the verification records failed:', error);
  } finally {
    clearTimeout(timeout);
  }

  // Anything that reaches here stopped early: a page that would not read, the
  // timeout, or the page cap. Answer with what was read and refuse to cache it,
  // so the next request tries again rather than being served a short list for
  // the next five minutes.
  return NextResponse.json(
    { dids: [...dids].sort(), available },
    { headers: { 'Cache-Control': UNAVAILABLE_CACHE_CONTROL } },
  );
}
