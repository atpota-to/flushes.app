/**
 * The fundraiser, in one file.
 *
 * Flushes does not take money. Every surface in the app points at /donate, and
 * /donate is the only page that links out to the charity's own platform, where
 * the giving actually happens. That is a deliberate boundary: no payment
 * handling, no charitable-solicitation registration, and no question anywhere
 * about where the money went, because it never passed through here.
 *
 * Two kinds of thing live in this module and both are here for the same reason
 * — so a change happens once rather than five times:
 *
 *   1. The campaign's facts. The link, the goal, the running total. All of it
 *      is edited by hand; see RAISED_USD for why there is no API call.
 *   2. The copy. The ask is three sentences and it is written once here, so the
 *      home masthead, /donate, /about, /stats and the post-flush line cannot
 *      drift into saying five slightly different things.
 *
 * No React, no DOM, no imports. The home page, the server-rendered pages and
 * the OG images can all read it.
 */

/** Who the money goes to. */
export const ORG_NAME = 'The Trevor Project';

/**
 * The charity's own front door, used as the fallback below and as the "read
 * about them first" link on /donate. Not a donation link — that is DONATE_URL.
 */
export const ORG_URL = 'https://www.thetrevorproject.org/';

/**
 * The named fundraiser's page on the charity's platform, or null until it
 * exists.
 *
 * A named fundraiser is what gives the progress bar something honest to show:
 * the total is public on their page, so anyone can check the number this app
 * prints against the source.
 *
 * Annotated `string | null` rather than inferred, so the `??` below stays a
 * real branch and TypeScript does not narrow the constant and start calling
 * the fallback unreachable. The fallback is not dead code — it is what this
 * app does if the fundraiser is ever wound up and the page stops resolving.
 */
export const FUNDRAISER_URL: string | null = 'https://give.thetrevorproject.org/flushes';

/**
 * The same page by its numeric id, which is what /flushes redirects to.
 *
 * Written down because it is where the two hand-maintained numbers below come
 * from, and because a vanity alias can be re-pointed while an id cannot. Not
 * linked from anywhere — the readable URL is the one people should see.
 */
export const FUNDRAISER_SOURCE = 'https://give.thetrevorproject.org/fundraiser/7428487';

/**
 * Where every "donate" link on /donate actually goes.
 *
 * The fallback is the charity's own front page rather than a guessed path at
 * their donate route: their homepage carries the donate button and cannot 404
 * on us, and a link that dead-ends is worse than one extra click.
 */
export const DONATE_URL: string = FUNDRAISER_URL ?? ORG_URL;

/**
 * What the campaign is aiming at, in whole dollars, when nothing better is
 * known.
 *
 * $5,000, which is what the fundraiser page itself declares — it is the
 * `goal_normalized` on FUNDRAISER_SOURCE. It is only a fallback: the published
 * record below carries its own `goalUsd`, and that wins wherever it exists, so
 * the goal moving does not need a deploy either.
 */
export const GOAL_USD = 5_000;

/* ==========================================================================
   The running total
   ==========================================================================

   The total is not in this file, and that is the point. It used to be a
   constant here, which meant the only way to say "we have raised another
   forty dollars" was a commit and a deploy — so in practice the number would
   have gone stale and a stale total is worse than none.

   It lives in a record instead: `im.flushing.fundraiser`, rkey `self`, in the
   repo of the account that runs the site. The account signs in, types the new
   figure into /admin, and every surface picks it up. Nothing here is a
   database: the record is public, it is in the site's own repo on its own PDS,
   anybody can read it with `com.atproto.repo.getRecord`, and it is a
   transcription of a total held by the charity rather than a ledger of
   anything Flushes has touched.

   Read path:  /api/fundraiser/total -> lib/pds getRecord -> parseFundraiserTotal
   Write path: /admin -> lib/api-client writeFundraiserTotal -> putRecord
   ========================================================================== */

/**
 * The repo the total is read from.
 *
 * A DID, not a handle, and deliberately: a handle is a claim that resolves
 * through DNS or a well-known file and can be moved or lost, whereas a DID is
 * the account. This app has already been bitten once by trusting a handle —
 * see the note about `alsoKnownAs` in NavigationBar — and "which repo is
 * authoritative about the money" is the last question to answer with a
 * mutable name.
 *
 * did:plc:omyqslmybfah7a5shue7hnqz is @flushes.app, resolved through
 * com.atproto.identity.resolveHandle.
 */
export const ADMIN_DID = 'did:plc:omyqslmybfah7a5shue7hnqz';

/** The same account, for the one place a person needs to read it. */
export const ADMIN_HANDLE = 'flushes.app';

/**
 * There is one of these records and it always has this key.
 *
 * `literal:self` in the lexicon, the same singleton convention
 * `app.bsky.actor.profile` uses — so updating the total is a `putRecord` that
 * replaces it rather than a `createRecord` that leaves a trail of stale
 * totals nothing knows how to order.
 */
export const FUNDRAISER_RKEY = 'self';

/** The published figures, once they have been read and found sound. */
export interface FundraiserTotal {
  /** Whole US dollars raised. */
  raisedUsd: number;
  /** Whole US dollars being aimed at. */
  goalUsd: number;
  /** When the figures were read off the fundraiser page, as an ISO datetime. */
  updatedAt: string;
}

/**
 * Narrow a record body into figures worth printing, or null.
 *
 * Nothing enforces a lexicon on the way out of a PDS — `getRecord` types the
 * body `unknown` for exactly this reason — so every field is checked rather
 * than trusted. A record that is missing a field, carries a string where a
 * number belongs, or claims a negative total is dropped whole rather than
 * partially believed: half a total is not a smaller truth, it is a different
 * number.
 *
 * The one thing deliberately NOT rejected is a total larger than the goal.
 * Passing the goal is the good outcome, and the bar caps its own fill.
 */
export function parseFundraiserTotal(value: unknown): FundraiserTotal | null {
  if (typeof value !== 'object' || value === null) return null;
  const body = value as Record<string, unknown>;

  const raised = body.raisedUsd;
  const goal = body.goalUsd;
  const updatedAt = body.updatedAt;

  if (typeof raised !== 'number' || !Number.isFinite(raised) || raised < 0) return null;
  if (typeof goal !== 'number' || !Number.isFinite(goal) || goal <= 0) return null;
  if (typeof updatedAt !== 'string' || Number.isNaN(new Date(updatedAt).getTime())) {
    return null;
  }

  return {
    raisedUsd: Math.floor(raised),
    goalUsd: Math.floor(goal),
    updatedAt,
  };
}

/**
 * How far along the campaign is, 0-100, or null when there is nothing to
 * measure. Capped at 100 so passing the goal fills the bar rather than
 * overrunning it, and floored at 0 so a typo cannot produce a negative width.
 */
export function progressPercent(total: FundraiserTotal | null): number | null {
  if (total === null || total.goalUsd <= 0) return null;
  return Math.max(0, Math.min(100, Math.round((total.raisedUsd / total.goalUsd) * 100)));
}

/**
 * Whole dollars, pinned to en-US.
 *
 * The locale is pinned for the same reason the odometer and the milestone
 * labels pin theirs: these strings are built once on the server and again
 * during hydration, and a host-locale format can group or symbol them
 * differently between the two, which React reports as a mismatch and recovers
 * from by throwing the server markup away.
 */
const MONEY = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  maximumFractionDigits: 0,
});

export function formatUsd(amount: number): string {
  return MONEY.format(Math.max(0, Math.round(amount)));
}

/**
 * "August 3, 2026" from an ISO datetime, or null if it cannot be read as one.
 *
 * The day only, never a time. The figure it dates is transcribed by hand every
 * few days; printing "14:32" beside it would claim a precision the whole
 * arrangement does not have.
 */
export function formatAsOf(iso: string | null): string | null {
  if (!iso) return null;
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return null;
  // UTC, and pinned like the locale is: read in the viewer's own zone, the
  // same instant is "August 3" for some readers and "August 2" for others, and
  // the server would have rendered whichever the build machine thought — which
  // is a hydration mismatch on a string that only needs to name a day.
  return parsed.toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    timeZone: 'UTC',
  });
}

/* ==========================================================================
   The copy
   ==========================================================================

   Written once, reused everywhere, and deliberately in a different register
   from the rest of the app. Flushes is a joke; these three sentences are not,
   and the moment they start doing bits the joke and the ask both stop working.
   No puns, no bathroom humour, no guilt, and one ask per surface.

   The pieces are separate strings rather than one paragraph because the
   surfaces are different lengths: the masthead has room for a label, the
   post-flush line has room for a sentence, /donate carries all of it.
   ========================================================================== */

/** The turn. Two sentences, and the whole argument is in them. */
export const STATEMENT_LEAD =
  'Flushes is a joke about bathrooms. Bathroom bills are not a joke.';

/** What the bills actually do, in one sentence. */
export const STATEMENT_WHY =
  'They make a normal daily thing dangerous for trans people.';

/** The ask. One sentence, no imperative stacking, no second request. */
export const ASK = `If this site made you laugh, put a few dollars toward ${ORG_NAME}.`;

/**
 * The masthead's label for the progress bar, and the shortest form of the ask
 * anywhere in the app.
 */
export const SHORT_ASK = `Raising for ${ORG_NAME}`;

/**
 * The navigation panel's button, in two lines.
 *
 * Two lines because one cannot do this job. A button in a site's own menu
 * reading "Donate" means "give money to this site" to every reader who has
 * ever seen one, and that is the single most important thing this button must
 * not say — Flushes is not asking for itself and never receives a penny of it.
 * So the label names the charity, and the line under it says outright who does
 * not get the money.
 */
export const NAV_ASK = `Donate to ${ORG_NAME}`;
export const NAV_NOTE = 'Our fundraiser. Flushes gets none of it.';

/**
 * The site's stance, sitting under the tagline.
 *
 * Not an ask and not a link — it is the one-liner that makes the fundraiser
 * make sense to somebody who never clicks anything, and it belongs to the
 * masthead's voice rather than to the donation copy above.
 */
export const ALL_GENDER_LINE = 'All-gender, always.';
