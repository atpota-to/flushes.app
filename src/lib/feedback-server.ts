/**
 * Reading the feedback board, server-side.
 *
 * Both feedback routes are thin over this file, because they need the same
 * three things and getting any of them slightly differently would mean the
 * board and a permalink disagreeing about whether a suggestion exists.
 *
 *   `loadSpace`      which board this is, out of the owner's repo
 *   `loadOwnerState` what the owner has said about it — statuses, hides
 *   `toBoardItem`    a hydrated discussion, counted, filtered and attributed
 *
 * ## Three sources, on purpose
 *
 * The board is assembled from three different places and each one is asked the
 * question it is actually authoritative for:
 *
 *   - **The owner's own PDS**, for the space record and for the owner's
 *     statuses and hides. These are claims *by* this site about its own board,
 *     so they are read from the repo that makes them rather than from an index
 *     that mirrors it. That is also what makes them cheap: one `listRecords`
 *     returns every status on the board, where asking an index per discussion
 *     would be one request per row.
 *   - **Constellation**, for which records point where. Nothing else knows,
 *     because the discussions live in strangers' repos and no listing of ours
 *     covers them.
 *   - **Slingshot**, for the record bodies, and **the AppView**, for who wrote
 *     them.
 *
 * ## What is cached and what is not
 *
 * The space and the owner state are cached in module scope, positives only.
 * Both are small, both change rarely, and both are read on every request to
 * every feedback surface. Nothing else is: a discussion body and its counts are
 * what the page is *for*, and the CDN header on each route is where their
 * freshness is decided, in the open.
 *
 * A failure is never cached. `lib/pds.ts` has the long version of why — one
 * aborted lookup written into a cache as "there is nothing there" served a
 * generic answer for ten minutes — and the shape of the mistake would be worse
 * here: a board that answered "not set up yet" until the process restarted.
 */

import { getProfiles, listRecords } from './pds';
import {
  distinctDids,
  getBacklinks,
  getCachedRecord,
  hydrate,
  linkCounts,
  linkRecords,
  mapWithConcurrency,
  type Backlink,
  type LinkCounts,
} from './microcosm';
import { moderateText } from './content-filter';
import { BOARD_OWNER_DID, type Author, type BoardItem } from './feedback';
import {
  DISCUSSION_NSID,
  DOWNVOTE_NSID,
  FEEDBACK_REPLY_NSID,
  HIDE_NSID,
  SPACE_NSID,
  STATUS_NSID,
  UPVOTE_NSID,
  latestStatus,
  parseDiscussion,
  parseModeration,
  parseSpace,
  parseStatus,
  toUri,
  type Discussion,
  type Space,
  type Status,
} from './userinput';

/** Server-only, for the same reason `microcosm.ts` is: the caches below. */
if (typeof window !== 'undefined') {
  throw new Error('src/lib/feedback-server.ts is server-only and must not be imported by client code');
}

/**
 * How many discussions are considered for one page of the board.
 *
 * This is a real ceiling and it is worth being honest about rather than hiding
 * behind a default page size. Sorting by score means every candidate has to be
 * counted before any of them can be ranked, and counting costs one Constellation
 * request each — so "show the top 20 of everything" is not cheaper than "fetch
 * 60 and rank them", it is the same work plus however much more the board has
 * grown.
 *
 * At 60 the board costs at most 120 outbound requests, run eight at a time,
 * behind a route cached for a minute at the CDN. The response reports
 * Constellation's own `total` alongside, so a board past this size can say
 * "showing 60 of 140" instead of quietly being wrong about what is on it.
 */
export const MAX_CANDIDATES = 60;

/** Outbound requests in flight at once, per batch. Polite, and pool-friendly. */
const CONCURRENCY = 8;

/** Replies fetched for one discussion. Past this the thread truncates. */
export const MAX_REPLIES = 100;

/**
 * `listRecords` pages walked when reading the owner's own collections.
 *
 * Three pages is 300 statuses or 300 hides. Reaching it means the oldest
 * decisions stop being applied, which for a status is a row losing its chip and
 * for a hide is something reappearing — so the walk is generous, and if a board
 * ever gets near it the answer is a different arrangement, not a bigger number.
 */
const OWNER_PAGE_LIMIT = 100;
const OWNER_MAX_PAGES = 3;

const SPACE_TTL_MS = 5 * 60 * 1000;
const OWNER_STATE_TTL_MS = 60 * 1000;

/* -------------------------------------------------------------------------
 * A one-entry cache
 * ---------------------------------------------------------------------- */

/**
 * Hold one value for a while.
 *
 * A whole `Map` with eviction, as `lib/pds.ts` needs, would be dressing here:
 * there is exactly one space and exactly one owner state, so there is exactly
 * one entry and nothing to evict.
 */
function cell<T>(ttlMs: number) {
  let value: T | null = null;
  let expiresAt = 0;

  return {
    get(): T | null {
      if (value === null || Date.now() > expiresAt) return null;
      return value;
    },
    set(next: T): T {
      value = next;
      expiresAt = Date.now() + ttlMs;
      return next;
    },
  };
}

const spaceCell = cell<Space>(SPACE_TTL_MS);

/* -------------------------------------------------------------------------
 * The space
 * ---------------------------------------------------------------------- */

/**
 * Three answers, not two.
 *
 * "There is no board" and "we could not find out whether there is a board" are
 * different things to put on a page — the first is a sentence about this site,
 * the second is an apology — and a `Space | null` return cannot tell them
 * apart. This is the same distinction `indexAvailable` draws for the rest of
 * the response, made at the one point where it is decided.
 */
export type SpaceResult =
  | { ok: true; space: Space }
  | { ok: true; space: null }
  | { ok: false };

/**
 * The board, out of the owner's repo.
 *
 * Read with `listRecords` against the owner's own PDS rather than through
 * Slingshot, for two reasons: Slingshot serves single records and not listings,
 * and this is the one read in the whole feature where the authoritative copy is
 * reachable and worth insisting on. Everything else on the page is a stranger's
 * record that only an index can find.
 *
 * The oldest record wins when there is more than one; `SPACE_TIE_BREAK` in
 * lib/feedback has the reasoning. `listRecords` returns record-key order, which
 * for TIDs is oldest first, so this is `records[0]` — but it is not written as
 * `records[0]`, because that reads as "whichever came back first" and would
 * survive a change of ordering without anybody noticing it had changed meaning.
 */
export async function loadSpace(signal: AbortSignal): Promise<SpaceResult> {
  const cached = spaceCell.get();
  if (cached) return { ok: true, space: cached };

  const page = await listRecords(BOARD_OWNER_DID, SPACE_NSID, { limit: 100 }, signal);
  if (page === null) return { ok: false };

  let oldest: Space | null = null;
  for (const record of page.records) {
    const space = parseSpace(record.uri, record.cid, record.value);
    if (!space) continue;
    if (oldest === null || space.uri < oldest.uri) oldest = space;
  }

  // A repo with no space record is a board that has not been opened yet, which
  // is a settled answer and not a failure — but it is not cached, because the
  // moment it stops being true is the moment somebody has just pressed the
  // button in /admin and is looking at this page to see whether it worked.
  if (!oldest) return { ok: true, space: null };

  return { ok: true, space: spaceCell.set(oldest) };
}

/* -------------------------------------------------------------------------
 * What the owner has said
 * ---------------------------------------------------------------------- */

export interface OwnerState {
  /** Discussion URI -> the owner's latest status on it. */
  statuses: Map<string, Status>;
  /** URIs of discussions and replies the owner has hidden on this board. */
  hidden: Set<string>;
}

const ownerStateCell = cell<OwnerState>(OWNER_STATE_TTL_MS);

/**
 * Every record in one of the owner's collections, to a page cap.
 *
 * Returns what it managed to read rather than null on a later page failing: a
 * partial set of statuses means some rows lose a chip, where discarding the lot
 * means every row does.
 */
async function listOwnerRecords(
  collection: string,
  signal: AbortSignal,
): Promise<{ uri: string; cid: string; value: unknown }[]> {
  const all: { uri: string; cid: string; value: unknown }[] = [];
  let cursor: string | undefined;

  for (let page = 0; page < OWNER_MAX_PAGES; page += 1) {
    const result = await listRecords(
      BOARD_OWNER_DID,
      collection,
      { limit: OWNER_PAGE_LIMIT, cursor },
      signal,
    );
    if (!result) break;
    all.push(...result.records);
    // Stop on no cursor, and on one that did not move — the guard every
    // paginated walk in this codebase carries, against a PDS that echoes its
    // own cursor forever.
    if (!result.cursor || result.cursor === cursor) break;
    cursor = result.cursor;
  }

  return all;
}

/**
 * The owner's statuses and hides for one space.
 *
 * Both collections are filtered to `space`, which is the point: this account
 * could in principle moderate more than one board, and a hide filed against a
 * different space is not a hide here. A status has no space field — it names
 * only its subject — so the space check for those happens where the discussion
 * is checked instead, since a status on a discussion that is not on this board
 * has nothing to attach to anyway.
 *
 * Read from the repo rather than from Constellation deliberately. The index
 * would answer the same question and would answer it per discussion; the repo
 * answers it for the whole board in one or two requests, and it is the copy
 * that cannot be stale or missing, because it is the copy the owner wrote.
 */
export async function loadOwnerState(space: Space, signal: AbortSignal): Promise<OwnerState> {
  const cached = ownerStateCell.get();
  if (cached) return cached;

  const [statusRecords, hideRecords] = await Promise.all([
    listOwnerRecords(STATUS_NSID, signal),
    listOwnerRecords(HIDE_NSID, signal),
  ]);

  const bySubject = new Map<string, Status[]>();
  for (const record of statusRecords) {
    const status = parseStatus(record.uri, record.value);
    if (!status) continue;
    const existing = bySubject.get(status.subjectUri);
    if (existing) existing.push(status);
    else bySubject.set(status.subjectUri, [status]);
  }

  const statuses = new Map<string, Status>();
  for (const [subjectUri, list] of bySubject) {
    const latest = latestStatus(list);
    if (latest) statuses.set(subjectUri, latest);
  }

  const hidden = new Set<string>();
  for (const record of hideRecords) {
    const moderation = parseModeration(record.value);
    if (moderation && moderation.spaceUri === space.uri) hidden.add(moderation.subjectUri);
  }

  return ownerStateCell.set({ statuses, hidden });
}

/* -------------------------------------------------------------------------
 * Discussions
 * ---------------------------------------------------------------------- */

/** Constellation's spelling for "records whose `space.uri` points here". */
export const DISCUSSION_SOURCE = `${DISCUSSION_NSID}:space.uri`;

/** And for "replies whose `subject.uri` points at this discussion". */
export const REPLY_SOURCE = `${FEEDBACK_REPLY_NSID}:subject.uri`;

/**
 * The discussions filed on a space: which ones exist, and what they say.
 *
 * Constellation answers the first half and returns pointers newest first;
 * Slingshot answers the second. Anything that fails either half is dropped —
 * a deleted discussion is still in the backlink index for a moment after it
 * stops being a record, and that moment is exactly when somebody has just taken
 * their suggestion back.
 *
 * The space is re-checked against every hydrated record even though
 * Constellation was asked about this space and nothing else. "Links to" is a
 * weaker claim than "belongs to": the index matched a string in a field, and
 * the field it matched is one a stranger wrote.
 */
export async function loadDiscussions(
  space: Space,
  signal: AbortSignal,
): Promise<{ discussions: Discussion[]; total: number } | null> {
  const page = await getBacklinks(
    space.uri,
    DISCUSSION_SOURCE,
    { limit: MAX_CANDIDATES },
    signal,
  );
  if (!page) return null;

  const bodies = await hydrate(page.links, CONCURRENCY, signal);

  const discussions: Discussion[] = [];
  for (const record of bodies) {
    if (!record) continue;
    const discussion = parseDiscussion(record.uri, record.cid, record.value);
    if (!discussion || discussion.spaceUri !== space.uri) continue;
    discussions.push(discussion);
  }

  return { discussions, total: page.total };
}

/** Every count Constellation holds, for a list of discussions, in parallel. */
export async function loadCounts(
  uris: readonly string[],
  signal: AbortSignal,
): Promise<Map<string, LinkCounts | null>> {
  const results = await mapWithConcurrency(uris, CONCURRENCY, (uri) => linkCounts(uri, signal));
  return new Map(uris.map((uri, index) => [uri, results[index]]));
}

/* -------------------------------------------------------------------------
 * Authors
 * ---------------------------------------------------------------------- */

/** Profiles for a set of DIDs, as an `Author` per DID, missing ones included. */
export async function loadAuthors(
  dids: readonly string[],
  signal: AbortSignal,
): Promise<Map<string, Author>> {
  const unique = [...new Set(dids)];
  const profiles = await getProfiles(unique, signal);

  return new Map(
    unique.map((did) => {
      const profile = profiles.get(did);
      return [
        did,
        {
          did,
          // The AppView's handle is a verified one — it reports `handle.invalid`
          // rather than a claim, and `getProfiles` drops that — so an absent
          // handle here means "not verified", which the UI renders as the DID
          // rather than as somebody's unverified word about their own name.
          handle: profile?.handle ?? null,
          displayName: profile?.displayName ?? null,
          avatar: profile?.avatar ?? null,
        },
      ];
    }),
  );
}

/* -------------------------------------------------------------------------
 * Assembly
 * ---------------------------------------------------------------------- */

/**
 * One discussion, ready to render, or null if it should not be.
 *
 * **This is the content gate.** A discussion is arbitrary text written by an
 * arbitrary person into their own repository, and there is no write path in
 * this codebase it has to come through — anybody can write the identical record
 * with `curl`, or on userinput.app, and Constellation will index it and this
 * function will find it. So `moderateText` runs here, on the way out, with the
 * same two tiers as every other read path in the app: hate speech and spam drop
 * the whole record, ordinary profanity renders asterisked.
 *
 * The title is gated and the body is gated separately. A suggestion whose body
 * fails but whose title is fine keeps its title and loses its body, because the
 * title is what the board is a list of and dropping the row would take a
 * legitimate request off the board over a word in its third paragraph.
 */
export function toBoardItem(
  discussion: Discussion,
  counts: LinkCounts | null,
  status: Status | null,
  author: Author,
): BoardItem | null {
  const title = moderateText(discussion.title);
  if (title === null) return null;

  const body = discussion.body === null ? null : moderateText(discussion.body);

  return {
    uri: discussion.uri,
    cid: discussion.cid,
    author,
    title,
    body,
    tags: discussion.tags,
    createdAt: discussion.createdAt,
    imageCount: discussion.imageCount,
    upvotes: distinctDids(counts, UPVOTE_NSID, 'subject.uri'),
    downvotes: distinctDids(counts, DOWNVOTE_NSID, 'subject.uri'),
    // Records rather than distinct accounts: one person can reply twice and
    // both are replies, where one person can only support a thing once.
    replyCount: linkRecords(counts, FEEDBACK_REPLY_NSID, 'subject.uri'),
    status: status
      ? {
          state: status.state,
          note: status.note,
          duplicateOfUri: status.duplicateOfUri,
          createdAt: status.createdAt,
        }
      : null,
  };
}

/**
 * Read one discussion by its parts, checked against the board it claims.
 *
 * Used by the thread route, where the URI comes from the address bar. Returning
 * null for a discussion filed on some other space is the check that stops this
 * site rendering an arbitrary record from an arbitrary repo under its own
 * chrome just because somebody pasted a URI into the path.
 */
export async function loadDiscussion(
  space: Space,
  repo: string,
  rkey: string,
  signal: AbortSignal,
): Promise<Discussion | null> {
  const record = await getCachedRecord(repo, DISCUSSION_NSID, rkey, signal);
  if (!record) return null;

  // The URI is rebuilt from the parts we asked for rather than taken from the
  // response, so a cache answering with somebody else's record cannot rename it
  // into the one that was requested.
  const discussion = parseDiscussion(toUri(repo, DISCUSSION_NSID, rkey), record.cid, record.value);
  if (!discussion || discussion.spaceUri !== space.uri) return null;
  return discussion;
}

/** The replies on one discussion, hydrated, unordered and unfiltered. */
export async function loadReplies(
  discussionUri: string,
  signal: AbortSignal,
): Promise<{ links: Backlink[]; bodies: ({ uri: string; cid: string; value: unknown } | null)[]; total: number } | null> {
  const page = await getBacklinks(discussionUri, REPLY_SOURCE, { limit: MAX_REPLIES }, signal);
  if (!page) return null;

  const bodies = await hydrate(page.links, CONCURRENCY, signal);
  return { links: page.links, bodies, total: page.total };
}
