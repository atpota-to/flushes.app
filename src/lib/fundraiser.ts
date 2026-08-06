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
 *   1. The campaign's facts, and how to read its running total. The total is
 *      not a constant here any more; see "The running total" below for the two
 *      sources and the order they are tried in.
 *   2. The copy. Every line of it is written here, so the home masthead,
 *      /donate, /about, /stats and the post-flush line cannot drift into saying
 *      five slightly different things.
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
 * The fundraising page's numeric id on GoFundMe Pro, which is what /flushes
 * redirects to.
 *
 * The id and not the alias, wherever a machine is doing the reading: a vanity
 * alias is a label the account holder can re-point or release, and the id is
 * the page.
 */
export const FUNDRAISER_PAGE_ID = 7428487;

/**
 * The same page by its id, for a person to open.
 *
 * Linked from /admin, so whoever is checking the figures can see the source
 * this app is reading. The readable /flushes URL is the one donors get.
 */
export const FUNDRAISER_SOURCE = `https://give.thetrevorproject.org/fundraiser/${FUNDRAISER_PAGE_ID}`;

/**
 * Where the total is read from, automatically.
 *
 * GoFundMe Pro is Classy rebranded, and this is the same unauthenticated
 * endpoint the public fundraiser page calls to draw its own progress bar —
 * served from the charity's own white-labelled domain, no key, no account, no
 * scraping of markup. It answers with the page's `total_raised`, `goal` and
 * `currency_code`, which is exactly the three things this app prints.
 *
 * What it is not: documented, or promised. Classy's documented API
 * (api.classy.org) is OAuth-only and issues credentials to the organization
 * running the campaign, which is The Trevor Project and not us. So this is a
 * public endpoint being used the way the public page uses it, and the code
 * around it is written on the assumption that it can disappear without notice:
 * every read is behind a timeout, every field is checked, and a failure falls
 * back to the hand-published record rather than to an error.
 *
 * It is read at most once every few minutes for the whole site — see the cache
 * on /api/fundraiser/total. That is the other half of using somebody else's
 * endpoint politely: never per visitor.
 */
export const FUNDRAISER_API_URL = `https://give.thetrevorproject.org/frs-api/fundraising-pages/${FUNDRAISER_PAGE_ID}`;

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
 * $1,000, which is what the fundraiser page itself declares — it is `goal` on
 * FUNDRAISER_SOURCE, and `raw_goal` says the same thing as "1000.000". (Not
 * `goal_normalized`, which this said for a while and which that endpoint
 * answers with null.)
 *
 * It is only a fallback, and it is the least accurate number in this file by
 * design: both live sources carry their own goal and either one wins wherever
 * it exists, so this is read only in the seconds before the first fetch lands
 * and in the case where nothing answered at all. It still wants to be right —
 * it sat at $5,000 while the page said $1,000, which made the bar's pre-fetch
 * state understate a 90% campaign as an 18% one.
 */
export const GOAL_USD = 1_000;

/**
 * Whether the bar draws a goal at all.
 *
 * False, and this is the switch that says so in one place. The $1,000 goal was
 * met and the campaign is carrying on indefinitely rather than being wound up
 * or given a new target, and a progress bar is the wrong shape for that: a
 * track needs a far end, and inventing one — rounding up to the next
 * five-thousand so the bar has somewhere to fill toward — would be a target
 * nobody actually set, drawn as though somebody had.
 *
 * So the total stands on its own. The number is the news, it only ever goes
 * up, and there is nothing left for it to be a share of.
 *
 * Everything the goal needs is still here and still read: `goalUsd` off both
 * sources, `pastGoalsUsd` off the record, the /admin panel that maintains
 * them, `progressPercent` and `goalCheckpoints`. None of it is deleted,
 * because "we are running a push to $10,000 through December" is a thing this
 * site might want to say again, and flipping this back is how it says it. What
 * the goal stops doing is being drawn.
 *
 * The met goals are not lost either — see `metGoals`, which is what puts
 * "Past our $1,000 goal." under a bar that no longer has a bar.
 *
 * Annotated `boolean` rather than inferred, for the reason FUNDRAISER_URL
 * above is annotated: inferred, this is the literal type `false`, and every
 * progress branch in the bar becomes provably unreachable — which is exactly
 * the code that has to stay compiled and checked for the flip to be a
 * one-character change rather than an archaeology exercise.
 */
export const SHOW_PROGRESS: boolean = false;

/* ==========================================================================
   The running total
   ==========================================================================

   The total is not in this file, and that is the point. It used to be a
   constant here, which meant the only way to say "we have raised another
   forty dollars" was a commit and a deploy — so in practice the number would
   have gone stale, and a stale total is worse than none.

   There are two sources now, and they are tried in this order:

   1. LIVE. FUNDRAISER_API_URL, GoFundMe Pro's own endpoint for the page. This
      is the real answer: nobody types anything, nobody remembers to, and the
      figure on this site is the figure on theirs give or take the cache.

   2. THE RECORD. `im.flushing.fundraiser`, rkey `self`, in the repo of the
      account that runs the site — published by hand through /admin. It exists
      because (1) is somebody else's undocumented endpoint and will eventually
      change shape, move, or be turned off, and the failure that should follow
      is "the number is a few days old" rather than "the bar disappeared".

   The record is also the override. If the live figure is ever wrong — a
   correction, an offline gift, a page that got re-pointed — turning the live
   read off is a one-line change to FUNDRAISER_API_URL and the record takes
   over immediately.

   One thing the record holds that the live figure cannot: the goals this
   campaign has had before this one. GoFundMe Pro reports the goal in force
   today and nothing about the ones before it, so raising the goal there would
   erase the one that was met — see `goalCheckpoints`. That is why the route
   reads the record even when the live figure wins: (1) for the money, (2) for
   the history behind it.

   Nothing here is a database, and nothing here is money. Both sources are
   transcriptions of a total the charity holds; Flushes never touches a penny
   of it.

   Read path:  /api/fundraiser/total -> live and lib/pds getRecord, together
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

/** Exactly what the published record stores. */
export interface FundraiserRecord {
  /** Whole US dollars raised. */
  raisedUsd: number;
  /** Whole US dollars being aimed at. */
  goalUsd: number;
  /**
   * Every goal this campaign has declared before the current one, ascending.
   * Empty for a campaign whose goal has never moved, which is most of them.
   */
  pastGoalsUsd: number[];
  /** When a person transcribed the figures, as an ISO datetime. */
  updatedAt: string;
}

/** Where a figure on screen came from. */
export type FundraiserSource = 'live' | 'record';

/**
 * The figures as the app shows them, and where they came from.
 *
 * `source` is not decoration. A live figure is current to within the cache and
 * needs no date beside it; a transcribed one is as old as whenever somebody
 * last typed it and would be a small lie without one. The bar reads this to
 * decide whether to print "Updated …" at all, and /admin reads it to say
 * whether the automatic sync is working.
 */
export interface FundraiserTotal {
  raisedUsd: number;
  goalUsd: number;
  /**
   * The goals this campaign declared before the current one, ascending.
   *
   * Always from the record, whichever source the figures came from — see
   * `withPastGoals`. The fundraiser platform reports the goal in force today
   * and nothing about the ones before it, so this is the only place the
   * history exists.
   */
  pastGoalsUsd: number[];
  source: FundraiserSource;
  /** Only ever set for `source: 'record'`. */
  updatedAt?: string;
}

/**
 * A money figure off the wire, as whole dollars, or null.
 *
 * Accepts a number or a numeric string, because the fundraiser API is not
 * consistent about which it sends — `total_raised` arrives as a number and
 * `raw_goal` as "5000.000" in the same response — and a total that stopped
 * rendering because a field changed from 4200 to "4200.000" would be a silly
 * way to lose the bar.
 *
 * Rounded DOWN, always. This app prints whole dollars, and of the two
 * directions to be wrong by under a dollar, the one that never claims more
 * than was actually given is the only one worth having.
 */
function toWholeDollars(value: unknown): number | null {
  const amount =
    typeof value === 'number'
      ? value
      : typeof value === 'string' && value.trim() !== ''
        ? Number(value)
        : NaN;
  if (!Number.isFinite(amount) || amount < 0) return null;
  return Math.floor(amount);
}

/**
 * A list of past goals off the wire, cleaned up into something the bar can
 * draw. Never null — an unreadable list is an empty one.
 *
 * Deliberately more forgiving than the figures below, and the asymmetry is the
 * point. A record whose `raisedUsd` is unreadable is dropped whole, because
 * half a total is a different number rather than a smaller truth. A past goal
 * is an annotation on top of a total that is already correct: one bad entry in
 * the list says nothing about the other entries and nothing at all about the
 * money, so the bad entry goes and the rest of the record stands. Dropping a
 * campaign's whole progress bar over a malformed decoration would be the
 * tail wagging the dog.
 *
 * Sorted and deduped here rather than at the call sites, so the bar can draw
 * the list in the order it arrives and /admin can append to it without
 * thinking about either.
 */
function toPastGoals(value: unknown): number[] {
  if (!Array.isArray(value)) return [];

  const goals = new Set<number>();
  for (const entry of value) {
    // Whole dollars, above zero. A zero or negative goal has no position on a
    // track, and a non-number is somebody else's bug.
    if (typeof entry !== 'number' || !Number.isFinite(entry) || entry < 1) continue;
    goals.add(Math.floor(entry));
  }

  return [...goals].sort((a, b) => a - b);
}

/**
 * Narrow a PDS record body into figures worth printing, or null.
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
export function parseFundraiserRecord(value: unknown): FundraiserRecord | null {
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
    pastGoalsUsd: toPastGoals(body.pastGoalsUsd),
    updatedAt,
  };
}

/** The record, as something to display. */
export function recordToTotal(record: FundraiserRecord): FundraiserTotal {
  return {
    raisedUsd: record.raisedUsd,
    goalUsd: record.goalUsd,
    pastGoalsUsd: record.pastGoalsUsd,
    source: 'record',
    updatedAt: record.updatedAt,
  };
}

/**
 * Put the record's goal history onto figures that came from somewhere else.
 *
 * The live endpoint answers with the goal in force today and no memory of the
 * ones before it, so on the path everybody is actually on — live figures, live
 * goal — the history has to be carried across from the record. That is why
 * /api/fundraiser/total reads both sources rather than stopping at the first
 * one that answers.
 *
 * Only past goals move: the figures stay exactly as the winning source gave
 * them, so this can never quietly mix a live total with a transcribed goal.
 */
export function withPastGoals(total: FundraiserTotal, pastGoalsUsd: number[]): FundraiserTotal {
  return { ...total, pastGoalsUsd: toPastGoals(pastGoalsUsd) };
}

/**
 * Narrow a GoFundMe Pro fundraising-page response into figures, or null.
 *
 * Three fields out of about forty, and every one of them checked. This is
 * somebody else's undocumented endpoint: it can change shape at any time, and
 * the correct response to a shape it has changed into is to return null and
 * let the caller fall back to the record — never to print half of it.
 *
 * The currency check is the one that is easy to leave out and expensive to
 * miss. Every figure this app prints is formatted with a dollar sign, so a
 * page that ever reported CAD or GBP would be rendered as USD and be wrong by
 * whatever the exchange rate is that day. If it is not USD we do not know how
 * to say it, so we do not.
 */
export function parseLiveFundraiser(value: unknown): FundraiserTotal | null {
  if (typeof value !== 'object' || value === null) return null;
  const body = value as Record<string, unknown>;

  if (body.currency_code !== 'USD') return null;

  const raisedUsd = toWholeDollars(body.total_raised);
  const goalUsd = toWholeDollars(body.goal);

  if (raisedUsd === null) return null;
  // A goal of zero is a page with no goal set, which the bar cannot draw a
  // share of. The record's goal, or the constant, is a better answer than a
  // division by nothing.
  if (goalUsd === null || goalUsd <= 0) return null;

  // Empty, always. This endpoint knows the goal it is on and nothing about the
  // ones before it; the route pairs this with the record's history through
  // `withPastGoals` above.
  return { raisedUsd, goalUsd, pastGoalsUsd: [], source: 'live' };
}

/**
 * Narrow what /api/fundraiser/total answered with.
 *
 * The browser re-checks the route's own output rather than trusting it: the
 * response is CDN-cached, so a copy minted by an older deployment can outlive
 * the code that made it, and this is what stops a shape from back then
 * reaching a component that expects today's.
 */
export function parseFundraiserTotal(value: unknown): FundraiserTotal | null {
  if (typeof value !== 'object' || value === null) return null;
  const body = value as Record<string, unknown>;

  const raisedUsd = toWholeDollars(body.raisedUsd);
  const goalUsd = toWholeDollars(body.goalUsd);
  if (raisedUsd === null || goalUsd === null || goalUsd <= 0) return null;

  const source: FundraiserSource = body.source === 'live' ? 'live' : 'record';
  const updatedAt =
    typeof body.updatedAt === 'string' && !Number.isNaN(new Date(body.updatedAt).getTime())
      ? body.updatedAt
      : undefined;

  // A record with no usable date is still a total; it just cannot say how old
  // it is, and the bar prints no "Updated …" for it.
  return {
    raisedUsd,
    goalUsd,
    pastGoalsUsd: toPastGoals(body.pastGoalsUsd),
    source,
    ...(updatedAt ? { updatedAt } : {}),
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

/** A goal this campaign used to have, placed on the current track. */
export interface GoalCheckpoint {
  /** The goal as it was declared, in whole dollars. */
  amountUsd: number;
  /** Where it sits along the track, 0-100. */
  percent: number;
  /** Whether the money is actually past it yet. */
  passed: boolean;
}

/**
 * The old goals, as marks on the bar the campaign is running now.
 *
 * The problem this solves: the goal is read live, so raising it silently
 * rewrites the bar. A campaign that had just finished filling a $1,000 track
 * would drop to a fifth full against $5,000 with nothing on screen saying the
 * first thousand had ever been asked for — the achievement erased by the
 * decision to aim higher, which is precisely backwards.
 *
 * Two rules decide what gets a mark:
 *
 *   Strictly below the current goal. A past goal equal to the current one is
 *   not past, and one above it has no position inside the track — that is the
 *   shape of a goal that was LOWERED, which is a real thing an operator might
 *   do and which this quietly declines to draw rather than pinning to the end
 *   and implying it was met.
 *
 *   Passed is measured against the money, not against the goal being replaced.
 *   Usually they agree, because a goal is normally raised after it is met. A
 *   goal raised early — $1,000 becomes $5,000 at $900 raised — leaves a mark
 *   the fill has not reached, and it is honest for that mark to sit ahead of
 *   the fill and wait.
 *
 * Ascending and deduped, which `toPastGoals` has already guaranteed.
 */
export function goalCheckpoints(total: FundraiserTotal | null): GoalCheckpoint[] {
  if (total === null || total.goalUsd <= 0) return [];

  return total.pastGoalsUsd
    .filter((amountUsd) => amountUsd > 0 && amountUsd < total.goalUsd)
    .map((amountUsd) => ({
      amountUsd,
      percent: (amountUsd / total.goalUsd) * 100,
      passed: total.raisedUsd >= amountUsd,
    }));
}

/**
 * Every goal this campaign has ever declared that the money has reached,
 * ascending.
 *
 * This is `goalCheckpoints` for a bar with no bar. The two differ on one
 * thing, and it is the current goal: a checkpoint is a mark on a track and the
 * goal being aimed at is the track's far end rather than a mark on it, so
 * `goalCheckpoints` excludes it. With nothing being aimed at, that distinction
 * has nothing to stand on — the $1,000 goal was declared, and met, and the
 * only reason it would not count as met is that we stopped drawing a bar. So
 * the current goal joins the past ones here and is judged the same way.
 *
 * Which means the $1,000 shows up with no admin action at all. Nobody has to
 * remember to file the met goal as a past one for the site to say it happened.
 *
 * Reached, not passed-and-replaced. The test is the money: a goal that was
 * raised before it was met is on the record and is not in this list, and it
 * joins the moment the total gets there.
 */
export function metGoals(total: FundraiserTotal | null): number[] {
  if (total === null) return [];

  const declared = new Set<number>(total.pastGoalsUsd);
  // A goal of zero is a page with no goal set, which is not a milestone.
  if (total.goalUsd > 0) declared.add(total.goalUsd);

  return [...declared]
    .filter((amount) => amount > 0 && total.raisedUsd >= amount)
    .sort((a, b) => a - b);
}

/**
 * "Past our $1,000 goal." — the milestone sentence, from bare figures.
 *
 * Shared by the two callers that need it so they cannot word it differently:
 * `checkpointNote` below, which feeds it the marks on a track, and the bar in
 * its goal-less mode, which feeds it `metGoals`.
 *
 * "Past our …", the same words the update post uses for the same event, so the
 * site and the posts about it do not describe one milestone two ways.
 */
export function goalsNote(amounts: number[]): string | null {
  if (amounts.length === 0) return null;

  const money = amounts.map((amount) => formatUsd(amount));
  // Built by hand rather than with Intl.ListFormat, for the reason the money
  // formatter is pinned to en-US: this string is built once on the server and
  // again while hydrating, and a host-locale list joins with different words.
  const list =
    money.length === 1
      ? money[0]
      : `${money.slice(0, -1).join(', ')} and ${money[money.length - 1]}`;

  return `Past our ${list} ${amounts.length === 1 ? 'goal' : 'goals'}.`;
}

/**
 * The one line that says what the marks on the track mean, or null.
 *
 * A notch with no words beside it is a mystery, and this is the only part of
 * the checkpoint that a screen reader gets — the marks themselves are drawn
 * aria-hidden, because a tick is a picture of this sentence rather than a
 * second fact.
 *
 * Only the marks the money is actually past. A goal raised before it was met
 * leaves a mark the fill has not reached, and "past our $5,000 goal" printed
 * under a bar that is nowhere near $5,000 would be the one plainly false
 * sentence in this file.
 *
 * "Past our …", the same words the update post uses for the same event, so the
 * site and the posts about it do not describe one milestone two ways.
 */
export function checkpointNote(checkpoints: GoalCheckpoint[]): string | null {
  return goalsNote(
    checkpoints
      .filter((checkpoint) => checkpoint.passed)
      .map((checkpoint) => checkpoint.amountUsd),
  );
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
   from the rest of the app. Flushes is silly; these three sentences are not,
   and the moment they start doing bits the app and the ask both stop working.
   No puns, no bathroom humour, no guilt, and one ask per surface.

   The pieces are separate strings rather than one paragraph because the
   surfaces are different lengths: the masthead has room for a label, the
   post-flush line for two sentences, /donate carries all of it.

   The post-flush line's two sentences are its own rather than borrowed from
   /donate's (FLUSH_NOTE_WHY and FLUSH_NOTE_ASK, below). It runs with no lead
   above it and lands on somebody who has just posted, and both of those change
   what the sentences can assume; the reasons are on the constants.
   ========================================================================== */

/**
 * The turn. Two sentences, and the whole argument is in them.
 *
 * This called Flushes "a joke about bathrooms" for a long time, and the word
 * was wrong about its own site. A joke is a thing with a punchline that is
 * over once you have heard it; Flushes is a silly app that people open every
 * day, which is why /about calls the start of it "a bit" rather than a gag.
 * "Joke" also handed away more than the sentence meant to: it said the whole
 * thing was unserious, on the one page where the site asks to be taken
 * seriously about something else.
 *
 * Both sentences carry the same adjective, because the repetition is the
 * mechanism rather than an accident of phrasing: light thing, same word, not
 * light at all. Anything replacing this has to keep two properties. The first
 * sentence says what Flushes is about, or the jump to bathroom bills in the
 * second has nothing to hinge on. The second is about bathroom bills by name,
 * because STATEMENT_WHY opens with "They" and carries no antecedent of its own
 * — see FLUSH_NOTE_WHY, which exists because that pronoun had nothing to point
 * at on the one surface this lead does not run above.
 */
export const STATEMENT_LEAD =
  'Flushes is a silly app about going to the bathroom. Bathroom bills are not silly.';

/** What the bills actually do, in one sentence. */
export const STATEMENT_WHY =
  'They make a normal daily thing dangerous for trans people.';

/**
 * The ask. One sentence, no imperative stacking, no second request.
 *
 * "Made you smile" and not "made you laugh", which is what it said while
 * STATEMENT_LEAD above it still called the site a joke. A laugh is what you
 * owe a joke; a smile is what a silly app actually gets, most days, from
 * somebody posting that they went to the bathroom. The smaller claim is also
 * the easier one to have met, and this sentence only works on a reader who
 * agrees with its premise.
 *
 * It names Flushes rather than "this site" for the same reason: the whole
 * statement now opens on the name, and a pronoun for it three sentences later
 * is a step further away from the reader, not closer.
 */
export const ASK = `If Flushes made you smile, put a few dollars toward ${ORG_NAME}.`;

/**
 * The post-flush line's own why, in place of STATEMENT_WHY.
 *
 * STATEMENT_WHY names what the bills do and opens with "They", which works on
 * /donate and /about because STATEMENT_LEAD sits directly above it and says what
 * "they" is. The post-flush note carries no lead, so there the pronoun had
 * nothing to point at. This sentence states the thing being defended instead of
 * naming the actor, which needs no antecedent and reads the same alone.
 */
export const FLUSH_NOTE_WHY =
  'Trans people should be able to use the bathroom safely and normally.';

/**
 * The post-flush line's ask, in place of ASK.
 *
 * Two differences from ASK, both because of where it appears. It says "you're
 * enjoying Flushes", present and ongoing, where ASK says "Flushes made you
 * smile" and puts it in the past: this lands on somebody who has just posted a
 * flush and is plainly still here, so the past tense would be describing a
 * visit they have not finished. And it names the fundraiser rather than only
 * the charity, so the surface furthest from /donate still says the money goes
 * to a campaign of ours running on the charity's platform.
 */
export const FLUSH_NOTE_ASK = `If you’re enjoying Flushes, contribute a few dollars towards our fundraiser for ${ORG_NAME}.`;

/**
 * The label above the progress bar, and the shortest form of the ask anywhere
 * in the app.
 *
 * It says what the money is for; ASK_CTA under it says who it goes to. That
 * split is the whole arrangement, and it used to hold only in the navigation
 * panel — this line named the charity everywhere else, because the bar's button
 * there read a bare "Donate" and a bare "Donate" under an unnamed cause is the
 * reading this file exists to prevent. The button names the charity on every
 * surface now, so the label is free to do the more useful half, and the pair
 * stopped needing a nav-only variant.
 *
 * "trans youth" rather than the charity's own description of itself. The Trevor
 * Project's remit is crisis support for LGBTQ+ young people, which is wider
 * than this line, so the line is narrower than the truth rather than wider than
 * it: everybody it names is somebody the money reaches. "Youth" rather than
 * "kids" because the people this is for are teenagers and young adults as much
 * as children, and being called a kid at nineteen is being talked past. It is also the reason
 * this site is raising anything — bathroom bills are the subject of the appeal
 * on /donate, and this is that appeal in three words.
 */
export const SHORT_ASK = 'Fundraising for trans youth';

/**
 * What follows the figure once there is no goal after it.
 *
 * The word the goal-less bar needs and the progress bar never did. "of $5,000"
 * said what the figure was a share of, and with nothing to be a share of, a
 * bare "$1,240" sitting at the end of a line is a quantity of dollars with no
 * claim attached — it could as easily be what the site costs to run.
 *
 * One word, because it is doing one word's worth of work: SHORT_ASK to its
 * left says what the money is for and the button under it says who it goes to,
 * so this only has to say that the figure was given rather than spent. The
 * longer forms — "raised for The Trevor Project", "raised so far" — either
 * repeat the button or apologise for the number.
 */
export const RAISED_SUFFIX = 'raised';

/**
 * Every button that asks for money, in this app's own chrome.
 *
 * It names the charity and never says a bare "Donate", which is the part that
 * carries the meaning: a button on a site's own page reading "Donate" means
 * "give money to this site" to every reader who has ever seen one, and Flushes
 * is not asking for itself. It was the navigation panel's button first and is
 * the fundraiser bar's default now, for the same reason in both places.
 *
 * There was a second line under it in the panel — "Our fundraiser. Flushes gets
 * none of it." — and it has gone. Naming the recipient in the label does most
 * of that work, and /donate is one tap away and spends a paragraph on precisely
 * this. Said twice in one panel it stops reading as a disclosure and starts
 * reading as protesting.
 */
export const ASK_CTA = `Donate to ${ORG_NAME}`;

/**
 * The trans flag, at the end of every donate control in the app.
 *
 * Written here rather than typed into each of the four buttons, because it is
 * not one character. It is U+1F3F3 U+FE0F U+200D U+26A7 U+FE0F — a waving white
 * flag, a variation selector, a zero-width joiner, the transgender symbol, and
 * another variation selector — and every part of that is invisible in an
 * editor. A copy that loses the joiner renders as a white flag followed by a
 * loose ⚧, which is a different thing on a button asking for money for trans
 * youth. One constant, and the codepoints are asserted in the test suite.
 *
 * It is decoration and not label: every button it sits on already says what it
 * does in words, so each one renders it inside an aria-hidden span rather than
 * letting a screen reader read "transgender flag" after a complete sentence.
 *
 * Every call site does the same two things with it, and both are load-bearing:
 *
 *   1. Joins it to the label with an escaped U+00A0 rather than a space.
 *      "Donate to The Trevor Project" wraps to two lines inside its own button
 *      on a 320px phone, and an ordinary space there lets the flag fall onto a
 *      line by itself. The escape and not a typed non-breaking space, because
 *      the character is invisible in an editor and the next person would tidy
 *      it into an ordinary one.
 *   2. Wraps the label and the flag together in one element. Every one of the
 *      four controls is a flex container, and flex makes an anonymous item out
 *      of each text run — so an unwrapped label and flag are two items, the
 *      non-breaking space between them binds nothing, and a label that wraps
 *      leaves the flag floating beside it, vertically centred against two
 *      lines. Inside one wrapper it is ordinary inline text again and (1)
 *      works. This is the bug that looks fixed at every width you happen to
 *      test at and appears at 320px.
 */
export const TRANS_FLAG = '\u{1F3F3}\u{FE0F}\u{200D}\u{26A7}\u{FE0F}';

/**
 * The site's stance, sitting under the tagline.
 *
 * Not an ask and not a link — it is the one-liner that makes the fundraiser
 * make sense to somebody who never clicks anything, and it belongs to the
 * masthead's voice rather than to the donation copy above.
 */
export const ALL_GENDER_LINE = 'All-gender, always.';
