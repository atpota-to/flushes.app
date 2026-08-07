/**
 * The feedback board, in one file: whose board it is, what the page says, and
 * the shapes its two routes answer with.
 *
 * The same arrangement `lib/fundraiser.ts` has and for the same reason — the
 * copy is written once so the page, the empty state, the composer and the
 * admin panel cannot drift into saying four slightly different things about
 * what this is.
 *
 * No React, no atproto SDK, no server-only imports. The routes, the pages, the
 * write path and /admin all read it.
 *
 * ## What the board is
 *
 * `app.userinput.*` is userinput.app's lexicon, not ours. A suggestion filed
 * here is an `app.userinput.discussion` record in the author's own repository
 * pointing at a space record in the Flushes account's repository, which is
 * exactly what a suggestion filed on userinput.app is. So this page is a second
 * front door onto one board rather than a private copy of one: a person who
 * would rather use userinput.app can, their post shows up here, and a vote cast
 * on either side is the same record counted by the same index.
 *
 * That is the whole argument for using somebody else's lexicon instead of
 * minting `im.flushing.suggestion`. A feedback board is not a thing this app is
 * about, it is plumbing every app needs — and the version of it that already
 * has a client, a schema and an index is worth more than the version that is
 * ours.
 */

import { ADMIN_DID, ADMIN_HANDLE } from './fundraiser';
import { STATUS_META, type SpaceTag, type StatusState } from './userinput';

/* -------------------------------------------------------------------------
 * Whose board
 * ---------------------------------------------------------------------- */

/**
 * The repo the space record lives in, which is what makes it this app's board.
 *
 * The same account that publishes the fundraiser total and the lexicons, and it
 * is not a coincidence: "the account that speaks for the site" is one idea, and
 * splitting it across two DIDs would mean two sets of credentials to hold and
 * two answers to "is this official". Imported rather than restated so there is
 * one place it is written down.
 *
 * Everything downstream follows from this constant. A `status` record only
 * counts as official if this DID wrote it; a `hide` only hides if this DID
 * wrote it; and a space in anybody else's repo is somebody else's board that
 * this app will not render.
 */
export const BOARD_OWNER_DID = ADMIN_DID;

/** The same account, for the one place a person reads it. */
export const BOARD_OWNER_HANDLE = ADMIN_HANDLE;

/**
 * The board this app renders, when the owner's repo holds more than one space.
 *
 * The oldest wins, by record key: space records are TID-keyed and TIDs sort by
 * creation time, so "the first space this account made" is a rule that needs no
 * configuration and gives the same answer on every request. The alternative —
 * an environment variable holding an at:// URI — is a second place for the
 * truth to live and a deploy step between creating the board and it appearing.
 *
 * /admin will not create a second space while one exists, so in practice there
 * is one. This rule is for the case where somebody makes another one on
 * userinput.app itself, in the same repo, and would otherwise silently move
 * this page to a board nobody linked here.
 */
export const SPACE_TIE_BREAK = 'the oldest space in the owner repo wins';

/* -------------------------------------------------------------------------
 * The copy
 * ---------------------------------------------------------------------- */

export const BOARD_TITLE = 'Feedback';

/** Three things a person can do here, named as three things they can do. */
export const BOARD_LEAD =
  'Ask for a feature, report a bug, or vote on what other people have asked for.';

/**
 * The one paragraph explaining where a suggestion goes.
 *
 * It is on the page rather than in a tooltip because it is the reason to use
 * this instead of a form: what you write is yours, it is not sitting in a
 * ticket queue this site controls, and deleting it from your repository deletes
 * it from here. Somebody about to type a complaint is entitled to know that
 * before they type it, not after.
 *
 * Three sentences, each ending on something a reader could go and check. The
 * version this replaces called the arrangement "one board with two front
 * doors", which is a nice image and left somebody who had not already
 * understood it no better off; what it was standing in for is the third
 * sentence.
 */
export const BOARD_EXPLAINER =
  'What you post here is a record in your own repository, the same as a flush. ' +
  'Delete it there and it leaves this page. ' +
  'The board uses userinput.app’s lexicon, so a suggestion filed on either site ' +
  'shows up on both, carrying the same votes and replies.';

/**
 * Shown when the board exists and nobody has filed anything yet.
 *
 * A statement, not an invitation. This renders directly under the composer, so
 * "be the first" was a line asking somebody to do a thing they were already
 * looking at the box for.
 */
export const BOARD_EMPTY = 'Nothing has been filed yet.';

/**
 * Shown when there is no space record at all.
 *
 * Written for a visitor rather than for whoever has to fix it: "not open yet"
 * is a true statement about the site that costs nobody an explanation, where an
 * error about a missing record in a repo is a stack trace with better grammar.
 * No "check back" after it, because nothing here knows when it will open.
 */
export const BOARD_UNCONFIGURED = 'The feedback board isn’t open yet.';

/** Shown when the index could not be reached, which is not the same as empty. */
export const BOARD_UNAVAILABLE =
  'Couldn’t reach the index the board reads from. Try again in a moment.';

export const COMPOSE_TITLE_PLACEHOLDER = 'What should change?';

/**
 * What to put in the box, for the two kinds of thing that get filed here.
 *
 * Named rather than gestured at. "Anything that would help" is true of every
 * box on the internet and tells nobody what to type; the two cases below are
 * what somebody reading a bug report and somebody reading a feature request
 * each actually need first.
 */
export const COMPOSE_BODY_PLACEHOLDER =
  'For a bug, what you did and what happened. For a request, what you’d use it for.';

/** The sign-in prompt, on the composer and on the vote controls alike. */
export const SIGNED_OUT_PROMPT = 'Sign in to post, vote and reply.';

/**
 * What the space is called and described as when /admin creates it.
 *
 * Defaults, not constants: the panel prefills these and whoever is standing
 * there can write something else. They are here so the first board is not
 * called "Untitled" because somebody was in a hurry.
 */
export const DEFAULT_SPACE_NAME = 'Flushes';
export const DEFAULT_SPACE_DESCRIPTION =
  'Feature requests, bug reports and complaints about flushes.app, the Internet’s Bathroom.';

/**
 * The tags a new board starts with.
 *
 * Five, because a filing UI with more categories than that is a taxonomy nobody
 * reads, and because these five are the ones an actual feedback board sorts
 * into. Editable from /admin afterwards.
 */
export const DEFAULT_SPACE_TAGS: SpaceTag[] = [
  { value: 'bug', label: 'Bug' },
  { value: 'feature', label: 'Feature' },
  { value: 'design', label: 'Design' },
  { value: 'accessibility', label: 'Accessibility' },
  { value: 'other', label: 'Other' },
];

/* -------------------------------------------------------------------------
 * Sorting
 * ---------------------------------------------------------------------- */

export const SORT_MODES = ['top', 'new', 'discussed'] as const;
export type SortMode = (typeof SORT_MODES)[number];

export const SORT_LABELS: Record<SortMode, string> = {
  top: 'Most wanted',
  new: 'Newest',
  discussed: 'Most discussed',
};

export function isSortMode(value: unknown): value is SortMode {
  return typeof value === 'string' && (SORT_MODES as readonly string[]).includes(value);
}

/**
 * The default, and the one worth arguing about.
 *
 * A feedback board sorted newest-first is a board where the best idea is
 * whatever was typed most recently, which makes voting decorative. Sorted by
 * score, the votes are the point — and the cost, that a new suggestion starts at
 * the bottom, is what "Newest" is there for.
 */
export const DEFAULT_SORT: SortMode = 'top';

/* -------------------------------------------------------------------------
 * The wire shapes
 * ---------------------------------------------------------------------- */

/** Whoever wrote something, as much as the AppView could tell us. */
export interface Author {
  did: string;
  handle: string | null;
  displayName: string | null;
  avatar: string | null;
}

/** A discussion on the board, hydrated and counted. */
export interface BoardItem {
  uri: string;
  cid: string;
  author: Author;
  title: string;
  body: string | null;
  tags: string[];
  createdAt: string;
  imageCount: number;
  /** Distinct accounts, not records. See `distinctDids` in lib/microcosm. */
  upvotes: number;
  downvotes: number;
  replyCount: number;
  /** The owner's latest word on this, or null if they haven't said one. */
  status: {
    state: StatusState;
    note: string | null;
    duplicateOfUri: string | null;
    createdAt: string;
  } | null;
}

export interface BoardSpace {
  uri: string;
  cid: string;
  name: string;
  description: string | null;
  tags: SpaceTag[];
}

export interface BoardResponse {
  /** Null when the owner's repo holds no space record — the board isn't open. */
  space: BoardSpace | null;
  items: BoardItem[];
  /** Every discussion on the board, which can exceed `items.length`. */
  total: number;
  /**
   * Did the query run?
   *
   * The same flag, meaning the same thing, as on the flush interaction routes:
   * an empty board and an unreachable index must not look alike to a client
   * holding a suggestion it just posted. False means "we could not ask", and
   * the page says so instead of saying nobody has filed anything.
   */
  indexAvailable: boolean;
}

/** One reply in a discussion's thread. */
export interface ThreadReply {
  uri: string;
  cid: string;
  author: Author;
  body: string;
  /** Null for a reply answering the discussion itself. */
  parentUri: string | null;
  createdAt: string;
  /** 0 for a top-level reply, +1 per level. See the route for how it is built. */
  depth: number;
}

export interface ThreadResponse {
  /** Null when the discussion is gone, or was never on this board. */
  discussion: BoardItem | null;
  replies: ThreadReply[];
  total: number;
  indexAvailable: boolean;
}

/* -------------------------------------------------------------------------
 * Reading the shapes
 * ---------------------------------------------------------------------- */

/** Net support. Can be negative, and the board shows it when it is. */
export function scoreOf(item: Pick<BoardItem, 'upvotes' | 'downvotes'>): number {
  return item.upvotes - item.downvotes;
}

/**
 * Sort a page of items for display.
 *
 * Done here rather than in the route so the client can re-sort without a round
 * trip: the board fetches once and the three sort buttons are free. The route
 * still applies the same function before it truncates, because *which* items
 * make the page depends on the order, and that decision cannot be made in the
 * browser.
 *
 * Every mode falls back to newest-first on a tie, and to the URI after that.
 * The second tie-break looks like paranoia and is not: without it, two items
 * with the same score and the same timestamp swap places between renders, which
 * on a board where a row can be clicked is a link that moves under the pointer.
 */
export function sortItems(items: readonly BoardItem[], mode: SortMode): BoardItem[] {
  const newest = (a: BoardItem, b: BoardItem) => timeOf(b.createdAt) - timeOf(a.createdAt);
  const stable = (a: BoardItem, b: BoardItem) => (a.uri < b.uri ? 1 : a.uri > b.uri ? -1 : 0);

  const comparators: Record<SortMode, (a: BoardItem, b: BoardItem) => number> = {
    top: (a, b) => scoreOf(b) - scoreOf(a) || newest(a, b) || stable(a, b),
    new: (a, b) => newest(a, b) || stable(a, b),
    discussed: (a, b) => b.replyCount - a.replyCount || newest(a, b) || stable(a, b),
  };

  return [...items].sort(comparators[mode]);
}

/**
 * A sortable time from a `createdAt` that a stranger wrote.
 *
 * These are claims, not commit times — a discussion's `createdAt` is whatever
 * its author's client put there, and one of them will eventually say 1970 or
 * 3025. Nothing here corrects that, because a feedback board is not a feed and
 * the cost is one row in the wrong place; what matters is that a comparator
 * never returns NaN, which corrupts an entire sort rather than one pair.
 */
function timeOf(value: string): number {
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? 0 : parsed;
}

/**
 * Where a discussion lives on this site.
 *
 * The handle when we have one and the DID when we do not, which is the same
 * trade `/flush/[handle]/[rkey]` makes: a handle is what a person would read
 * out loud, and a DID is what still resolves after they change it.
 */
export function discussionPath(uri: string, handle: string | null): string | null {
  if (!uri.startsWith('at://')) return null;
  const parts = uri.slice('at://'.length).split('/');
  if (parts.length !== 3 || parts.some((part) => !part)) return null;
  return `/feedback/${encodeURIComponent(handle ?? parts[0])}/${encodeURIComponent(parts[2])}`;
}

/** How to write an author's name, given how little we might know about it. */
export function authorName(author: Author): string {
  if (author.displayName) return author.displayName;
  if (author.handle) return `@${author.handle}`;
  return author.did;
}

/** The label and tone for a status, or null. Re-exported so pages import once. */
export function statusMeta(state: StatusState) {
  return STATUS_META[state];
}
