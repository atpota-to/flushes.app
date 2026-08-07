/**
 * The feedback board: which space this is, and what has been filed on it.
 *
 * One request from the page, and behind it three services — the owner's PDS for
 * the space and its moderation, Constellation for which discussions point at
 * it, Slingshot for what those discussions say. `lib/feedback-server.ts` holds
 * all three and the reasoning for each; this route is the order they happen in
 * and the decisions about what to do when one of them does not answer.
 *
 * Those decisions, in one place, because they are the whole contract:
 *
 *   space is null, indexAvailable true    the board has not been opened yet
 *   space is null, indexAvailable false   we could not reach the owner's repo
 *   items empty,   indexAvailable true    nobody has filed anything
 *   items empty,   indexAvailable false   we could not reach the index
 *
 * The page renders four different sentences for those, which is the point of
 * carrying the flag: an outage that looks like an empty board is how a person
 * concludes their suggestion was deleted.
 *
 * `total` is Constellation's count over the whole board and can exceed
 * `items.length`. Two things narrow the list — the candidate ceiling in
 * `feedback-server.ts` and the content filter — and both are things the reader
 * should be able to notice, so the count they are being compared against is the
 * real one rather than the length of what survived.
 */

import { NextRequest, NextResponse } from 'next/server';
import {
  DEFAULT_SORT,
  isSortMode,
  sortItems,
  type BoardItem,
  type BoardResponse,
} from '@/lib/feedback';
import {
  loadAuthors,
  loadCounts,
  loadDiscussions,
  loadOwnerState,
  loadSpace,
  toBoardItem,
} from '@/lib/feedback-server';

export const dynamic = 'force-dynamic';

const DEFAULT_LIMIT = 30;
const MAX_LIMIT = 60;

/**
 * A minute at the CDN, five more serving the stale copy while it refreshes.
 *
 * Longer than the fifteen seconds the flush interaction routes take, and the
 * difference is what the surface is for: a reply thread is a conversation
 * somebody is in the middle of, and a feedback board is a list that changes a
 * few times a day. The cost of the longer window is that a suggestion can take
 * a minute to appear for other people — and none at all for the person who
 * filed it, because the composer puts it on the board optimistically.
 *
 * It also bounds the outbound work: up to 120 requests to two donated servers,
 * once a minute, however many people are reading.
 */
const CACHE_CONTROL = 'public, s-maxage=60, stale-while-revalidate=300';

/** The whole route's budget. Every upstream has its own, shorter, inside it. */
const BUDGET_MS = 12_000;

export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  // Read once and then narrowed, rather than `isSortMode(get(...)) ? get(...)`:
  // two calls are two values as far as the type checker is concerned, and the
  // guard on the first says nothing about the second.
  const requestedSort = params.get('sort');
  const sort = isSortMode(requestedSort) ? requestedSort : DEFAULT_SORT;
  const limit = parseLimit(params.get('limit'));
  const tag = params.get('tag');

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), BUDGET_MS);

  try {
    const spaceResult = await loadSpace(controller.signal);
    if (!spaceResult.ok) return answer({ space: null, items: [], total: 0, indexAvailable: false });
    if (!spaceResult.space) {
      // A settled answer: this account has no space record. Cached like any
      // other, because "the board is not open" is a fact about the site and not
      // an error, and the page has a sentence for it.
      return answer({ space: null, items: [], total: 0, indexAvailable: true }, CACHE_CONTROL);
    }

    const space = spaceResult.space;
    const spacePayload = {
      uri: space.uri,
      cid: space.cid,
      name: space.name,
      description: space.description,
      tags: space.tags,
    };

    const listing = await loadDiscussions(space, controller.signal);
    if (!listing) {
      return answer({ space: spacePayload, items: [], total: 0, indexAvailable: false });
    }

    // The owner's state is loaded alongside the counts rather than before them:
    // it is a read of a different server and neither depends on the other, so
    // making them sequential would add a round trip to every board render for
    // no reason.
    const [ownerState, counts] = await Promise.all([
      loadOwnerState(space, controller.signal),
      loadCounts(
        listing.discussions.map((discussion) => discussion.uri),
        controller.signal,
      ),
    ]);

    // Hidden first, so the profile lookup below is not spent on the authors of
    // rows nobody will see.
    const visible = listing.discussions.filter(
      (discussion) => !ownerState.hidden.has(discussion.uri),
    );

    const authors = await loadAuthors(
      visible.map((discussion) => discussion.authorDid),
      controller.signal,
    );

    const items: BoardItem[] = [];
    for (const discussion of visible) {
      const item = toBoardItem(
        discussion,
        counts.get(discussion.uri) ?? null,
        ownerState.statuses.get(discussion.uri) ?? null,
        authors.get(discussion.authorDid) ?? {
          did: discussion.authorDid,
          handle: null,
          displayName: null,
          avatar: null,
        },
      );
      if (item) items.push(item);
    }

    // Filtered after sorting rather than before, so a tag filter narrows a
    // ranked list instead of ranking a narrowed one. Same items either way;
    // this ordering just means `sortItems` is called once on the full set and
    // the client can re-sort what it holds without asking again.
    const ranked = sortItems(items, sort);
    const filtered = tag ? ranked.filter((item) => item.tags.includes(tag)) : ranked;

    return answer(
      {
        space: spacePayload,
        items: filtered.slice(0, limit),
        total: listing.total,
        indexAvailable: true,
      },
      CACHE_CONTROL,
    );
  } catch (error) {
    // An abort here is this route's own budget expiring, which is a failure to
    // ask rather than an answer — reported as one, and never cached.
    console.error('feedback board failed:', error instanceof Error ? error.message : error);
    return answer({ space: null, items: [], total: 0, indexAvailable: false });
  } finally {
    clearTimeout(timer);
  }
}

function answer(body: BoardResponse, cacheControl = 'no-store') {
  return NextResponse.json(body, { headers: { 'Cache-Control': cacheControl } });
}

/**
 * Clamp rather than reject, as the replies route does: `limit` is a hint about
 * how much of a board to draw, and rejecting `?limit=500` turns a client asking
 * for too much into a page that does not load at all.
 */
function parseLimit(raw: string | null): number {
  if (raw === null || raw.trim() === '') return DEFAULT_LIMIT;
  const value = Number(raw);
  if (!Number.isFinite(value)) return DEFAULT_LIMIT;
  return Math.min(Math.max(Math.floor(value), 1), MAX_LIMIT);
}
