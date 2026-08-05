/**
 * The text of a "Flushes update" — the periodic post about how the network is
 * doing — assembled from the same figures /stats shows everybody else.
 *
 * There is no new data here and there is deliberately no new endpoint. Every
 * number this module prints already exists on a public route: the aggregates
 * come from `/api/bluesky/stats` and the money from `/api/fundraiser/total`.
 * What this adds is the sentence each one is worth, and the arithmetic of
 * fitting a selection of them under a post limit.
 *
 * Two rules the copy is held to, both of which are easy to lose the next time
 * a line is added:
 *
 *   1. **Never print a number that is not there.** Half the stats payload is
 *      optional — see the note on `Stats` in the route — and the honest
 *      response to a missing figure is to drop the whole sentence rather than
 *      render "undefined flushers" or, worse, quietly say zero. Every builder
 *      below returns `null` for data it does not have, and a `null` line is
 *      not offered as a tick box at all.
 *   2. **The fundraiser line does not do bits.** The rest of this file can be
 *      as silly as the app is; that one sentence is in the register of
 *      `lib/fundraiser.ts`, for the reasons written at the top of it.
 *
 * Pure, and no React or DOM: the panel in /admin renders it, and the test
 * suite builds every line from fixtures without a browser.
 */

import { countGraphemes } from './reply-limits';
import {
  ALL_GENDER_LINE,
  ORG_NAME,
  TRANS_FLAG,
  formatUsd,
  type FundraiserTotal,
} from './fundraiser';
import { PRODUCTION_ORIGIN } from './site-url';
import type { EmojiTrend, LeaderboardEntry } from './types/stats';

/**
 * Bluesky's cap on a post, in graphemes.
 *
 * `app.bsky.feed.post`'s text field is `maxGraphemes: 300` (and 3000 bytes,
 * which 300 graphemes of anything reasonable cannot reach). Counted with
 * `countGraphemes` and not `String.length` for the reason written on that
 * function: this text is full of emoji, and 🚽 costs two UTF-16 code units
 * while 🏳️‍⚧️ costs five. A counter that used `.length` would refuse to compose a
 * post Bluesky would have accepted.
 */
export const MAX_POST_GRAPHEMES = 300;

/**
 * Where the post points.
 *
 * Production, always, and pinned rather than derived from the origin the admin
 * page happens to be served from — the same rule the share buttons on /stats
 * and /profile already follow. This composes a public post, and a public post
 * should never carry a testing.flushes.app link.
 */
export const UPDATE_LINKS = [
  { href: PRODUCTION_ORIGIN, label: 'The feed' },
  { href: `${PRODUCTION_ORIGIN}/stats`, label: 'The stats page' },
  { href: `${PRODUCTION_ORIGIN}/donate`, label: 'The fundraiser' },
] as const;

export type UpdateLinkHref = (typeof UPDATE_LINKS)[number]['href'];

/** Every sentence the generator knows how to write, in the order it writes them. */
export type UpdateLineId =
  | 'lead'
  | 'scale'
  | 'pace'
  | 'month'
  | 'emoji'
  | 'mover'
  | 'board'
  | 'fundraiser'
  | 'stance'
  | 'invite';

/** One tickable sentence. */
export interface UpdateLine {
  id: UpdateLineId;
  /** What the tick box says. Names the fact, not the sentence. */
  label: string;
  /** The sentence itself. Only lines that have one are ever returned. */
  text: string;
}

/**
 * The slice of `/api/bluesky/stats` this module reads.
 *
 * Written out here rather than imported from the route because the route's own
 * type is not exported and, more usefully, because the optionality is the
 * point: these are the same fields marked optional in the payload, and every
 * one of them is a `null` line rather than a crash when it is absent.
 */
export interface UpdateStats {
  totalCount?: number;
  flushesPerDay?: number;
  totalFlushers?: number;
  monthlyActiveFlushers?: number;
  dailyActiveFlushers?: number;
  newFlushers?: number;
  emojiStats?: { emoji: string; count: number }[];
  emojiTrends?: EmojiTrend[];
  leaderboard?: LeaderboardEntry[];
  leaderboard30d?: LeaderboardEntry[];
}

/**
 * What is ticked when the panel first opens.
 *
 * Five lines and a link, which lands at a little over half the limit with the
 * figures this app actually has — leaving room to tick one more or to write a
 * sentence of your own at the top, which is the normal way this gets used. The
 * order is fixed by `UpdateLineId` above, not by this list.
 */
export const DEFAULT_UPDATE_LINES: readonly UpdateLineId[] = [
  'lead',
  'scale',
  'month',
  'emoji',
  'fundraiser',
];

/** Whole numbers, pinned to en-US for the same reason `formatUsd` is. */
function formatCount(n: number): string {
  return n.toLocaleString('en-US');
}

/** A finite, non-negative number, or null. Everything off the wire goes through this. */
function figure(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
}

/** "flush" / "flushes", and the handful of other places one word has to agree with a count. */
function plural(n: number, one: string, many: string): string {
  return n === 1 ? one : many;
}

/**
 * The first row of a board that has a handle on it.
 *
 * A row without one is a DID, and a DID is not something to put in a post
 * about who is doing well — so this looks past those rather than printing
 * `did:plc:…` or inventing a name for somebody.
 */
function topNamed(board: LeaderboardEntry[] | undefined): LeaderboardEntry | null {
  if (!Array.isArray(board)) return null;
  return board.find((row) => typeof row.handle === 'string' && row.handle.trim() !== '') ?? null;
}

/* ==========================================================================
   The sentences
   ==========================================================================

   One function per line, each returning the sentence or null. They are
   separate functions rather than a switch so that each one's own reasons can
   sit on it, and so the test suite can starve one of data without building a
   whole payload around it.
   ========================================================================== */

/** "Flushes update 🚽" — a header for the post, not a fact about anything. */
function leadLine(): string {
  return 'Flushes update 🚽';
}

/**
 * The headline pair: how many flushes, by how many people.
 *
 * One line and one tick box for two figures, because neither is worth much
 * without the other — a total with no population behind it could be one person
 * with a script, and a population with no total could be an empty room.
 */
function scaleLine(stats: UpdateStats): string | null {
  const flushes = figure(stats.totalCount);
  const people = figure(stats.totalFlushers);
  if (flushes === null || people === null) return null;

  // "the Atmosphere" without introduction, the way /about says the rest of the
  // app is entitled to — this post lands on Bluesky, where the word is already
  // in the room.
  return `${formatCount(flushes)} ${plural(flushes, 'flush', 'flushes')} from ${formatCount(
    people,
  )} ${plural(people, 'person', 'people')}, all of it on the Atmosphere.`;
}

/**
 * How fast the place moves.
 *
 * Both figures arrive rounded to one decimal from the SQL, and both are
 * printed as they arrive: rounding 5.9 to "about 6" reads better and would be
 * a second opinion about a number the stats page prints exactly.
 */
function paceLine(stats: UpdateStats): string | null {
  const perDay = figure(stats.flushesPerDay);
  const peoplePerDay = figure(stats.dailyActiveFlushers);
  if (perDay === null) return null;

  if (peoplePerDay === null) {
    return `${formatCount(perDay)} ${plural(perDay, 'flush', 'flushes')} a day, on average.`;
  }
  return `${formatCount(perDay)} ${plural(
    perDay,
    'flush',
    'flushes',
  )} a day from ${formatCount(peoplePerDay)} ${plural(
    peoplePerDay,
    'person',
    'people',
  )}, on an average day.`;
}

/**
 * The last 30 days: who flushed, and who had never flushed before.
 *
 * The two are one sentence because the second is the interesting half and it
 * needs the first to be read against — "30 new flushers" alone says nothing
 * about whether that is most of the room or a rounding error.
 *
 * `newFlushers` is optional in the payload and the sentence survives without
 * it. It is dropped rather than defaulted to zero: "none of them new" is a
 * claim, and a missing field is not evidence for it.
 */
function monthLine(stats: UpdateStats): string | null {
  const active = figure(stats.monthlyActiveFlushers);
  if (active === null) return null;

  const fresh = figure(stats.newFlushers);
  const head = `${formatCount(active)} ${plural(active, 'person', 'people')} ${plural(
    active,
    'has',
    'have',
  )} flushed in the last 30 days`;

  if (fresh === null || fresh === 0) return `${head}.`;
  return `${head}, ${formatCount(fresh)} of them for the first time.`;
}

/** The most-used emoji in the palette, all time. */
function emojiLine(stats: UpdateStats): string | null {
  const top = Array.isArray(stats.emojiStats) ? stats.emojiStats[0] : undefined;
  if (!top || typeof top.emoji !== 'string' || top.emoji === '') return null;

  const count = figure(top.count);
  if (count === null || count === 0) return null;

  return `Most-flushed emoji: ${top.emoji}, ${formatCount(count)} ${plural(
    count,
    'time',
    'times',
  )}.`;
}

/**
 * The biggest mover of the last 30 days.
 *
 * The trends list arrives sorted by `abs(delta)`, so the first row is the
 * mover whichever direction it moved — and this says which. A row that did not
 * move at all is not a trend and returns null rather than "up 0%".
 *
 * `pctChange` is null when nothing used the emoji in the earlier window, which
 * is a division by zero on the stats page and reads as "new" there. Here it
 * gets the sentence it deserves instead of a percentage that does not exist.
 */
function moverLine(stats: UpdateStats): string | null {
  const top = Array.isArray(stats.emojiTrends) ? stats.emojiTrends[0] : undefined;
  if (!top || typeof top.emoji !== 'string' || top.emoji === '') return null;

  const delta = typeof top.delta === 'number' && Number.isFinite(top.delta) ? top.delta : null;
  if (delta === null || delta === 0) return null;

  if (top.prevCount === 0) {
    return `Biggest mover: ${top.emoji}, which nobody had used at all until this month.`;
  }

  const pct = typeof top.pctChange === 'number' && Number.isFinite(top.pctChange)
    ? top.pctChange
    : null;
  const direction = delta > 0 ? 'up' : 'down';
  // Whole percent, where the stats page shows one decimal. "Up 43.2%" in a post
  // claims a precision the figure does not have — it is a count of emoji over
  // thirty days, and one more flush would move it by a point.
  const size =
    pct === null
      ? `by ${formatCount(Math.abs(delta))}`
      : `${formatCount(Math.round(Math.abs(pct)))}%`;

  return `Biggest mover: ${top.emoji}, ${direction} ${size} in 30 days.`;
}

/**
 * Who is top of the board — the 30-day one where there is one.
 *
 * The window matters more than the crown. All-time first place has been the
 * same account for most of this app's life, so an update post that reprinted
 * it every week would be saying nothing; the 30-day board is the one that
 * actually changes, and the sentence names the window so nobody reads it as
 * the all-time record.
 */
function boardLine(stats: UpdateStats): string | null {
  const windowed = topNamed(stats.leaderboard30d);
  if (windowed) {
    const count = figure(windowed.count);
    if (count === null || count === 0) return null;
    return `@${windowed.handle} is top of the 30-day board with ${formatCount(count)} ${plural(
      count,
      'flush',
      'flushes',
    )}.`;
  }

  const allTime = topNamed(stats.leaderboard);
  if (!allTime) return null;
  const count = figure(allTime.count);
  if (count === null || count === 0) return null;

  return `@${allTime.handle} leads all time with ${formatCount(count)} ${plural(
    count,
    'flush',
    'flushes',
  )}.`;
}

/**
 * The money.
 *
 * Whatever the site is showing at the time — live figure or published record,
 * this does not distinguish, because the difference is about how fresh the
 * number is and by the time anybody reads the post it is a few days old
 * either way.
 *
 * Passing the goal gets its own sentence rather than "$1,240 of $1,000", which
 * reads as a mistake. That is the good outcome and should look like one.
 */
function fundraiserLine(total: FundraiserTotal | null): string | null {
  if (total === null) return null;

  const raised = figure(total.raisedUsd);
  const goal = figure(total.goalUsd);
  if (raised === null || raised === 0) return null;

  if (goal === null || goal <= 0) {
    return `${formatUsd(raised)} raised for ${ORG_NAME}.`;
  }
  if (raised >= goal) {
    return `${formatUsd(raised)} raised for ${ORG_NAME}, past our ${formatUsd(goal)} goal.`;
  }
  return `${formatUsd(raised)} of our ${formatUsd(goal)} goal raised for ${ORG_NAME}.`;
}

/**
 * The stance, verbatim from the masthead.
 *
 * Three words, and read from the constant rather than retyped: it is written
 * once in `lib/fundraiser.ts` precisely so every surface says the same thing,
 * and a post going out under the app's own name is the last place to start
 * saying a fifth version of it. The flag comes from the same file for the
 * reason written on it — three of its five codepoints are invisible in an
 * editor, so it is never typed into a call site.
 */
function stanceLine(): string {
  return `${ALL_GENDER_LINE} ${TRANS_FLAG}`;
}

/** The one imperative in the whole post, and only if it is ticked. */
function inviteLine(): string {
  return 'Sign in with Bluesky and flush.';
}

/* ==========================================================================
   Assembly
   ========================================================================== */

/**
 * Every sentence that can be written from the figures given, in post order.
 *
 * Lines with no data are absent rather than present-and-disabled: a tick box
 * that cannot be ticked is a thing to wonder about, and the panel already says
 * out loud when the stats did not load at all.
 */
export function updateLines(
  stats: UpdateStats | null,
  fundraiser: FundraiserTotal | null,
): UpdateLine[] {
  const s = stats ?? {};

  const candidates: { id: UpdateLineId; label: string; text: string | null }[] = [
    { id: 'lead', label: 'Header line', text: leadLine() },
    { id: 'scale', label: 'Flushes and flushers', text: scaleLine(s) },
    { id: 'pace', label: 'Flushes per day', text: paceLine(s) },
    { id: 'month', label: 'Active and new this month', text: monthLine(s) },
    { id: 'emoji', label: 'Top emoji', text: emojiLine(s) },
    { id: 'mover', label: 'Biggest emoji mover', text: moverLine(s) },
    { id: 'board', label: 'Top of the board', text: boardLine(s) },
    { id: 'fundraiser', label: 'Fundraiser total', text: fundraiserLine(fundraiser) },
    { id: 'stance', label: 'All-gender, always', text: stanceLine() },
    { id: 'invite', label: 'Invitation to flush', text: inviteLine() },
  ];

  return candidates.filter((line): line is UpdateLine => line.text !== null);
}

/**
 * The post.
 *
 * One sentence per line, then a blank line, then the URL. Newlines rather than
 * a run-on paragraph because this is a bulletin and reads like one, and
 * because Bluesky renders them — the four characters that costs buy a post
 * somebody can scan in the feed without opening.
 *
 * The link is not optional and is not a tick box. It is the entire point of
 * posting, it is appended here rather than left to the caller, and it is the
 * last thing in the string so that a draft trimmed by hand loses a statistic
 * before it loses the way in.
 */
export function buildUpdate(
  lines: UpdateLine[],
  selected: ReadonlySet<UpdateLineId>,
  link: string,
): string {
  const body = lines
    .filter((line) => selected.has(line.id))
    .map((line) => line.text)
    .join('\n');

  return body === '' ? link : `${body}\n\n${link}`;
}

/**
 * How much room is left, and whether the post can be sent.
 *
 * Returned together rather than computed twice: the counter and the disabled
 * state of the button are the same question, and this app has been bitten
 * before by a composer that displayed one limit and enforced another.
 */
export function measureUpdate(text: string): {
  used: number;
  remaining: number;
  overBy: number;
  fits: boolean;
} {
  const used = countGraphemes(text);
  const remaining = MAX_POST_GRAPHEMES - used;
  return {
    used,
    remaining,
    overBy: Math.max(0, -remaining),
    fits: used > 0 && remaining >= 0,
  };
}

/**
 * The Bluesky composer, pre-filled.
 *
 * The same intent URL the share buttons on /stats and /profile use. It opens
 * the composer with the text in it and posts nothing by itself — the post is
 * still made by a person pressing a button in Bluesky's own UI, which is the
 * only way this app has ever posted anything on anyone's behalf.
 */
export function composeIntentUrl(text: string): string {
  return `https://bsky.app/intent/compose?text=${encodeURIComponent(text)}`;
}
