/**
 * Who has been marked as a fundraiser donor.
 *
 * One collection, in one repo, read straight from that repo's PDS: the
 * `im.flushing.donor` records in `ADMIN_DID`, which /admin writes by hand. No
 * database is involved, and that is a decision rather than an omission — see
 * "Why there is no table for this" below.
 *
 * It answers two questions at once, and they are genuinely different:
 *
 *   `dids`    the set behind the badge and the sticker. "Does this account have
 *             one" is a membership test and a DID answers it exactly. This is
 *             the older half of the contract and has not changed.
 *   `donors`  the same people with a name and a face, newest first, for the
 *             surfaces that thank them by name. Hydrated from the AppView here
 *             rather than in the browser, so the profile lookup happens once per
 *             cache window for the whole site instead of once per visitor. The
 *             browser shuffles this for display — see lib/useDonors — which is
 *             why the order here is the honest one rather than the shown one:
 *             a cached response is read by every visitor, so it must not be the
 *             thing that decides who each of them sees.
 *
 * Only four fields of a profile survive the hydration — see `projectProfile` in
 * lib/pds, which is an allowlist for the same reason `projectDonation` is.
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
import { getProfiles, listRecords, type ActorProfile } from '@/lib/pds';
import { ADMIN_DID } from '@/lib/fundraiser';
import {
  DONOR_MAX_PAGES,
  DONOR_PAGE_LIMIT,
  byNewestFirst,
  parseDonorRecord,
  type Donor,
  type DonorRecord,
} from '@/lib/donors';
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

/**
 * The whole request — both reads — and not per call: no page view waits five
 * seconds on this, and the hydration below shares the budget rather than
 * getting a fresh one. A record walk that used it all leaves the donors with
 * the names their own records stored, which is the right way round.
 */
const TIMEOUT_MS = 5_000;

/**
 * Every donor record in the collection, newest first, one per person.
 *
 * `complete` is the difference between reaching the end of the collection and
 * stopping early — a page that would not read, the timeout, or the page cap —
 * and it is what decides whether the answer is worth caching.
 */
async function readDonorRecords(
  signal: AbortSignal,
): Promise<{ records: DonorRecord[]; available: boolean; complete: boolean }> {
  const found: DonorRecord[] = [];
  let available = false;
  let complete = false;
  let cursor: string | undefined;

  try {
    for (let page = 0; page < DONOR_MAX_PAGES; page += 1) {
      const result = await listRecords(
        ADMIN_DID,
        DONOR_NSID,
        { limit: DONOR_PAGE_LIMIT, cursor },
        signal,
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
        if (parsed) found.push(parsed);
      }

      // The end of the collection, which is the only way to finish complete.
      // A cursor that did not move counts as the end too: a PDS that echoes the
      // same one forever would otherwise have this re-read one page ten times
      // and then answer as though the list were truncated. It is the guard
      // `listMyReactions` carries, for the same reason.
      if (!result.cursor || result.cursor === cursor) {
        complete = true;
        break;
      }
      cursor = result.cursor;
    }
  } catch (error) {
    // The timeout firing mid-walk arrives here as an abort. Everything read
    // before it still stands; it is just not the whole list.
    console.error('Donors: reading the verification records failed:', error);
  }

  // Sorted before the dedupe, so that the record kept for somebody marked twice
  // — which /admin refuses to create but nothing stops being written by hand —
  // is the newer of the two rather than whichever the PDS paged first.
  found.sort(byNewestFirst);

  const seen = new Set<string>();
  const records = found.filter((record) => {
    if (seen.has(record.subject)) return false;
    seen.add(record.subject);
    return true;
  });

  return { records, available, complete };
}

/**
 * The records, with a name and a face on them.
 *
 * The AppView's handle wins over the record's own, and that ordering is the
 * point rather than a preference: the record's handle was true when somebody
 * typed it into /admin and a handle can be changed or lost since, whereas the
 * AppView is the index that owns the namespace. So the stored one is a fallback
 * for an account the AppView cannot answer for at all, which is exactly what it
 * was written down for.
 *
 * A failed lookup costs an avatar, never a place in the list.
 */
async function hydrate(
  records: readonly DonorRecord[],
  signal: AbortSignal,
): Promise<{ donors: Donor[]; hydrated: boolean }> {
  if (records.length === 0) return { donors: [], hydrated: true };

  let profiles = new Map<string, ActorProfile>();
  try {
    profiles = await getProfiles(
      records.map((record) => record.subject),
      signal,
    );
  } catch (error) {
    // An abort or a network failure. The donors below keep their stored names.
    console.error('Donors: reading the profiles failed:', error);
  }

  const donors = records.map((record) => {
    const profile = profiles.get(record.subject);
    const handle = profile?.handle ?? record.handle;
    return {
      did: record.subject,
      ...(handle ? { handle } : {}),
      ...(profile?.displayName ? { displayName: profile.displayName } : {}),
      ...(profile?.avatar ? { avatar: profile.avatar } : {}),
    };
  });

  return { donors, hydrated: profiles.size > 0 };
}

export async function GET() {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), TIMEOUT_MS);

  try {
    const { records, available, complete } = await readDonorRecords(controller.signal);
    const { donors, hydrated } = await hydrate(records, controller.signal);

    // `dids` is the badge contract and stays exactly as it was: sorted, so the
    // body is byte-identical between two requests that read the same records.
    // `donors` is the display list, newest first — which is when the records
    // were written, not the order anybody sees them in; the browser shuffles it
    // per page load so that a capped row does not always name the same four.
    //
    // The two carry the same DIDs, which is not an accident to tidy away. They
    // answer different questions — "who has a badge" is a set, "who do we draw
    // and in what order" is a list — and only the first of them has ever been
    // part of this route's contract, so a response cached from a deployment
    // before this change still puts every badge on the page.
    const body = { dids: donors.map((donor) => donor.did).sort(), donors, available };

    // Cached only when the whole collection was read *and* the profiles came
    // back. A blip at the AppView would otherwise pin a list with no faces on
    // it in front of everybody for the next five minutes.
    const cacheable = complete && hydrated;

    return NextResponse.json(body, {
      headers: { 'Cache-Control': cacheable ? CACHE_CONTROL : UNAVAILABLE_CACHE_CONTROL },
    });
  } finally {
    clearTimeout(timeout);
  }
}
