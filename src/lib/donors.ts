/**
 * Fundraiser donors, in one file.
 *
 * `im.flushing.donor` is a statement by the account that runs the site that
 * somebody gave to the fundraiser: one record per person, written by hand
 * through /admin, read by everybody. It is the same shape and the same
 * arrangement as `app.bsky.graph.verification` — one repo asserts something
 * about another account, and anybody who disagrees can go and look at the
 * record — and it is here for the same reason that one exists: there is no
 * other way to say "this account is that thing" on a network with no server in
 * the middle.
 *
 * ==========================================================================
 * What this is not
 * ==========================================================================
 *
 * It is not a donor list, and nothing in this app can build one. Flushes never
 * reads who gave from the fundraiser's platform — see the header of
 * lib/donations.ts for the boundary and why it is drawn where it is — so the
 * only route from "somebody donated" to a record here runs through a person
 * telling us they did and asking to be marked. The record says a person asked
 * to be named; it is not evidence, and it does not carry an amount, a date of
 * giving, an email address or a real name, because this app holds none of
 * those and should never be the place they first appear.
 *
 * It is also, unavoidably, a public claim about somebody else — the one thing
 * lib/oauth/scopes.ts says a repo has no private half to hold. That is exactly
 * why it is written by one account rather than by the person it names, and why
 * both the write path (`createDonorVerification` in api-client.ts, which
 * refuses to run as anybody but the site's own account) and /admin state the
 * consent rule in words: only people who asked. Deleting a record is one click
 * on the same screen, and the deletion propagates the way every other deletion
 * on this network does.
 *
 * ==========================================================================
 * Where it is read
 * ==========================================================================
 *
 * `/api/donors` lists the collection out of ADMIN_DID's repo and answers with
 * the DIDs and nothing else. No index is involved and none is wanted: this is
 * one collection in one repo, which is a single `listRecords` call, and a table
 * this repo cannot write — ingest is a shared consumer maintained elsewhere,
 * see the README — would be a second copy that could only ever be more stale
 * than the first.
 *
 * No React and no DOM, so the route, the client store and the tests can all
 * reach the same verdict. The one import is lib/fundraiser, which has neither
 * either — see `formatVerifiedAt` at the foot of this file for why a date
 * formatter is borrowed rather than written twice.
 */

import { formatAsOf } from './fundraiser';

/* ==========================================================================
   Identifiers
   ========================================================================== */

/**
 * A DID, loosely: `did:<method>:<identifier>`.
 *
 * Loosely on purpose. The strict grammar is in the atproto spec and this is not
 * an implementation of it — nothing downstream of this file dereferences the
 * value, it is compared against `entry.authorDid` for equality and rendered.
 * What the check is actually for is keeping something that is not an identifier
 * at all out of a set that decides whose posts get a sticker, so it is anchored
 * at both ends, it requires the two colons, and it bounds the length. The
 * method is lowercase per the spec; the identifier is not case-folded, because
 * `did:web:` percent-encodes and DIDs are compared as exact strings.
 */
const DID = /^did:[a-z]+:[A-Za-z0-9._:%-]{1,2048}$/;

/**
 * A handle, loosely: a domain name with at least one dot.
 *
 * The same reasoning and a lower stake — this one is only ever printed. A
 * handle that fails it is dropped and the record still stands on its `subject`,
 * which is the field that means anything.
 */
const HANDLE = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/i;

export function isDid(value: unknown): value is string {
  return typeof value === 'string' && DID.test(value);
}

export function isHandle(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 253 && HANDLE.test(value);
}

/* ==========================================================================
   The record
   ========================================================================== */

/** Exactly what an `im.flushing.donor` record stores. */
export interface DonorRecord {
  /** The DID being named as a donor. */
  subject: string;
  /**
   * That account's handle when the record was written, or absent. A label, not
   * an identity — see the lexicon. Nothing resolves anybody through this.
   */
  handle?: string;
  /** When the record was written, as an ISO datetime. */
  createdAt: string;
}

/** A record plus where it lives, which is what deleting one needs. */
export interface DonorVerification extends DonorRecord {
  /** `at://<admin did>/im.flushing.donor/<rkey>`. */
  uri: string;
}

/**
 * Narrow a PDS record body into a donor record, or null.
 *
 * Nothing enforces a lexicon on the way out of a PDS, so every field is checked
 * rather than trusted, exactly as in `parseFundraiserRecord`. The asymmetry
 * between the three fields is the design:
 *
 *   - A bad `subject` drops the record whole. It is the only field that names
 *     anybody, and half a claim about a person is not a smaller claim, it is a
 *     claim about somebody else.
 *   - A bad `createdAt` drops it too, because the admin list is ordered by it
 *     and a record that cannot say when it was written sorts anywhere at all.
 *   - A bad `handle` is dropped on its own and the record survives. It is a
 *     label; the DID is the record.
 */
export function parseDonorRecord(value: unknown): DonorRecord | null {
  if (typeof value !== 'object' || value === null) return null;
  const body = value as Record<string, unknown>;

  if (!isDid(body.subject)) return null;

  const createdAt = body.createdAt;
  if (typeof createdAt !== 'string' || Number.isNaN(new Date(createdAt).getTime())) {
    return null;
  }

  return {
    subject: body.subject,
    createdAt,
    ...(isHandle(body.handle) ? { handle: body.handle } : {}),
  };
}

/**
 * Newest first, and stable.
 *
 * `createdAt` is a string this app wrote a moment before the record, so ties
 * are possible and a comparator that returns 0 for them would leave the order
 * to the PDS's paging. The DID breaks them, which is arbitrary but is the same
 * arbitrary answer on every render.
 */
export function byNewestFirst(a: DonorRecord, b: DonorRecord): number {
  const at = new Date(a.createdAt).getTime();
  const bt = new Date(b.createdAt).getTime();
  if (at !== bt) return bt - at;
  return a.subject < b.subject ? -1 : a.subject > b.subject ? 1 : 0;
}

/**
 * Narrow what /api/donors answered with into the set the badges read.
 *
 * Checked on this side rather than trusted from the route, for the reason
 * `parseFundraiserTotal` gives: the response is CDN-cached, so a body minted by
 * an older deployment can outlive the code that made it. A malformed entry is
 * dropped rather than failing the list — one unreadable DID should cost one
 * badge, not everybody's.
 */
export function parseDonorDids(value: unknown): Set<string> {
  const dids = new Set<string>();
  if (typeof value !== 'object' || value === null) return dids;

  const raw = (value as Record<string, unknown>).dids;
  if (!Array.isArray(raw)) return dids;

  for (const entry of raw) {
    if (isDid(entry)) dids.add(entry);
  }
  return dids;
}

/* ==========================================================================
   How much of the collection is read
   ==========================================================================

   `listRecords` pages at 100. Ten pages is a thousand donors, which is two
   hundred times what a five-thousand-dollar fundraiser will produce and is
   here as a bound on the work rather than as a limit anybody will meet — an
   unbounded walk of a collection is a loop whose length is decided by whoever
   writes the records, and that is true even when the writer is us.

   If it is ever reached, the effect is that the oldest verifications stop
   carrying a badge, which is the failure worth having: quiet, partial, and
   nothing like the badge appearing on the wrong person.
   ========================================================================== */

export const DONOR_PAGE_LIMIT = 100;
export const DONOR_MAX_PAGES = 10;

/* ==========================================================================
   The copy
   ========================================================================== */

/**
 * 💜, which is what a donation already looks like in this app — `DonationRow`
 * has carried it since donation rows existed. A second glyph for the same
 * event would be a second thing to learn.
 *
 * Not the trans flag, deliberately, even though every donate button in the app
 * ends in one: on a button the flag says what the money is for, and on a
 * person's post it would say something about the person.
 */
export const DONOR_EMOJI = '💜';

/**
 * The sticker on a flush, and it says "donor" rather than "verified donor".
 *
 * Short because it is a sticker and the milestone labels beside it are two
 * words; and "verified" because that word belongs to the badge on the profile,
 * where there is room to say who did the verifying. On a feed row it would read
 * as a checkmark from a platform, which is the one thing this is not.
 */
export const DONOR_STICKER_LABEL = 'donor';

/** The badge on a profile. */
export const DONOR_BADGE_LABEL = 'Fundraiser donor';

/**
 * What the badge says when you hover or focus it, and what a screen reader
 * gets instead of the two words above.
 *
 * It names who is making the claim, because that is the whole content of the
 * claim: a badge that says "donor" and nothing else is a platform asserting a
 * fact, and this is one account saying something about another in public where
 * it can be checked. The same sentence is the sticker's accessible name.
 */
export const DONOR_BADGE_TITLE =
  'Flushes has recorded that this account gave to the fundraiser.';

/**
 * "August 5, 2026" from a record's `createdAt`, or null if it cannot be read.
 *
 * `formatAsOf` rather than a second formatter, because it is the identical
 * decision made for the identical reason and both dates appear on the same
 * screen: the day only and never a time, pinned to en-US and to UTC, because
 * these strings are built on the server and again during hydration and a
 * host-locale format can differ between the two. Read in the viewer's own zone
 * the same instant is "August 5" for some readers and "August 4" for others.
 *
 * The name is not shared, because what the date means is not: the fundraiser's
 * says when a figure was transcribed, and this says when somebody was marked —
 * which is not when they gave, and nothing in this app knows when that was.
 */
export function formatVerifiedAt(iso: string): string | null {
  return formatAsOf(iso);
}
