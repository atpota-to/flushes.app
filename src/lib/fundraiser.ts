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
 * What the campaign is aiming at, in whole dollars.
 *
 * $5,000, which is what the fundraiser page itself declares — it is the
 * `goal_normalized` on FUNDRAISER_SOURCE. If the goal is raised over there,
 * raise it here too, or the bar will read past 100% and stay pinned full.
 */
export const GOAL_USD = 5_000;

/**
 * What the fundraiser has raised, in whole dollars, or null while there is no
 * number worth printing.
 *
 * Typed by hand off the fundraiser page, because there is no public API to
 * read it from and hitting a charity's donation page on every page view is not
 * something to do to somebody else's server. So this is a number a human
 * updates, and TOTAL_AS_OF is printed beside it wherever it appears — a total
 * with no date on it reads as live, and this one is not.
 *
 * TO UPDATE: open FUNDRAISER_SOURCE, read the raised figure, put it here, and
 * set TOTAL_AS_OF to today. Both, every time: a total whose date is months old
 * is a different kind of wrong from no total at all, but it is still visibly
 * honest, which is the point of printing the date.
 *
 * It is null rather than 0 today, and that is a judgement rather than a gap in
 * the data — the page reported $0 raised against the $5,000 goal when this
 * shipped, which is simply what a fundraiser looks like on the day it opens.
 * The bar renders null as the goal and the ask with no track at all, and an
 * empty track on launch day says "nobody has given" far louder than it says
 * "this is new". Put the real number in the moment there is one.
 */
export const RAISED_USD: number | null = null;

/**
 * When RAISED_USD was last copied across, as an ISO date, or null if there is
 * no total to date. Kept as a plain date string rather than a Date so it
 * formats identically on the server and during hydration.
 */
export const TOTAL_AS_OF: string | null = null;

/**
 * How far along the campaign is, 0-100, or null when there is nothing to
 * measure. Capped at 100 so passing the goal fills the bar rather than
 * overrunning it, and floored at 0 so a typo cannot produce a negative width.
 */
export function progressPercent(): number | null {
  if (RAISED_USD === null || GOAL_USD <= 0) return null;
  return Math.max(0, Math.min(100, Math.round((RAISED_USD / GOAL_USD) * 100)));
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

/** "August 3, 2026" from an ISO date, or null if it cannot be read as one. */
export function formatAsOf(iso: string | null): string | null {
  if (!iso) return null;
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return null;
  // UTC, so a date entered as a bare "2026-08-03" — which parses as midnight
  // UTC — does not print as the day before for anyone west of Greenwich.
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
 * The site's stance, sitting under the tagline.
 *
 * Not an ask and not a link — it is the one-liner that makes the fundraiser
 * make sense to somebody who never clicks anything, and it belongs to the
 * masthead's voice rather than to the donation copy above.
 */
export const ALL_GENDER_LINE = 'All-gender, always.';
