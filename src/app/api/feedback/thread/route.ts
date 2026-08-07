/**
 * One suggestion and everything said under it.
 *
 * The permalink's data, and the board route's second half done for a single
 * discussion: the same space check, the same counts, the same content gate, and
 * then the replies — which the board does not fetch at all, because a board
 * shows how many there are and a permalink shows what they say.
 *
 * `uri` is required and is checked to be an `app.userinput.discussion` URI, and
 * the discussion is then checked to belong to this board. Both checks matter
 * for the same reason: the URI comes out of a URL, so without them this route
 * is a general-purpose reader that will hydrate any record in any repo and
 * serve it under this site's name.
 *
 * Replies come back in reading order — pre-order depth-first, each reply
 * immediately followed by its own subtree — so a client can render the array as
 * it stands, indenting by `depth`. It must not re-sort. `lib/thread-order.ts`
 * has the reasoning; this route is its second caller and the reason it is a
 * module rather than two copies.
 */

import { NextRequest, NextResponse } from 'next/server';
import { moderateText } from '@/lib/content-filter';
import type { Author, ThreadReply, ThreadResponse } from '@/lib/feedback';
import {
  loadAuthors,
  loadCounts,
  loadDiscussion,
  loadOwnerState,
  loadReplies,
  loadSpace,
  toBoardItem,
} from '@/lib/feedback-server';
import { buildThread } from '@/lib/thread-order';
import { DISCUSSION_NSID, parseFeedbackReply, parseUri } from '@/lib/userinput';

export const dynamic = 'force-dynamic';

/**
 * Shorter than the board's minute.
 *
 * A thread is a conversation somebody may be in the middle of, and the same
 * fifteen seconds `/api/flush/replies` takes is the right window for one — long
 * enough to absorb a page being opened twice, short enough that a reply posted
 * on another device shows up while you are still looking at it.
 */
const CACHE_CONTROL = 'public, s-maxage=15, stale-while-revalidate=60';

const BUDGET_MS = 12_000;

export async function GET(request: NextRequest) {
  const uri = request.nextUrl.searchParams.get('uri');
  if (!uri) return badRequest('uri is required');

  const parsed = parseUri(uri);
  if (!parsed || parsed.collection !== DISCUSSION_NSID) {
    return badRequest('uri must be an at:// uri for an app.userinput.discussion');
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), BUDGET_MS);

  try {
    const spaceResult = await loadSpace(controller.signal);
    if (!spaceResult.ok) return answer(unavailable());
    if (!spaceResult.space) {
      // No board means nothing can be on it. A settled answer, cacheable, and
      // distinct from the outage above.
      return answer({ discussion: null, replies: [], total: 0, indexAvailable: true }, CACHE_CONTROL);
    }
    const space = spaceResult.space;

    const discussion = await loadDiscussion(space, parsed.repo, parsed.rkey, controller.signal);
    if (!discussion) {
      // Deleted, never existed, or filed on somebody else's board. All three
      // are "there is nothing here", which is what the page renders as a 404 —
      // and all three are answers rather than failures, so the flag stays true.
      return answer({ discussion: null, replies: [], total: 0, indexAvailable: true }, CACHE_CONTROL);
    }

    const [ownerState, counts, replyPage] = await Promise.all([
      loadOwnerState(space, controller.signal),
      loadCounts([discussion.uri], controller.signal),
      loadReplies(discussion.uri, controller.signal),
    ]);

    // A hidden discussion reads as a missing one. The alternative — a page
    // saying "this was hidden" — is a second surface for whatever got it
    // hidden, which is the opposite of hiding it.
    if (ownerState.hidden.has(discussion.uri)) {
      return answer({ discussion: null, replies: [], total: 0, indexAvailable: true }, CACHE_CONTROL);
    }

    const parsedReplies = [];
    for (const record of replyPage?.bodies ?? []) {
      if (!record) continue;
      const reply = parseFeedbackReply(record.uri, record.cid, record.value);
      if (!reply || reply.subjectUri !== discussion.uri) continue;
      if (ownerState.hidden.has(reply.uri)) continue;

      // The gate, same two tiers as everywhere else: hate speech and spam drop
      // the reply, ordinary profanity renders asterisked.
      const body = moderateText(reply.body);
      if (body === null) continue;

      parsedReplies.push({ ...reply, body });
    }

    const authors = await loadAuthors(
      [discussion.authorDid, ...parsedReplies.map((reply) => reply.authorDid)],
      controller.signal,
    );
    const authorFor = (did: string): Author =>
      authors.get(did) ?? { did, handle: null, displayName: null, avatar: null };

    const item = toBoardItem(
      discussion,
      counts.get(discussion.uri) ?? null,
      ownerState.statuses.get(discussion.uri) ?? null,
      authorFor(discussion.authorDid),
    );
    // Null means the title itself failed the content filter, which is the one
    // case where there is a record but nothing to render. Same answer as a
    // missing one.
    if (!item) {
      return answer({ discussion: null, replies: [], total: 0, indexAvailable: true }, CACHE_CONTROL);
    }

    // `parent` is optional in this lexicon and absent means "answering the
    // discussion", where `im.flushing.reply` spells the same thing as a parent
    // equal to the root. Normalised to the root here so the shared thread
    // builder has one notion of top-level; the response puts the null back, so
    // a client can tell a direct reply from one that names its parent.
    const threaded = buildThread(
      parsedReplies.map((reply) => ({ ...reply, parentUri: reply.parentUri ?? discussion.uri })),
      discussion.uri,
    );

    const replies: ThreadReply[] = threaded.map((reply) => ({
      uri: reply.uri,
      cid: reply.cid,
      author: authorFor(reply.authorDid),
      body: reply.body,
      parentUri: reply.parentUri === discussion.uri ? null : reply.parentUri,
      createdAt: reply.createdAt,
      depth: reply.depth,
    }));

    return answer(
      {
        discussion: item,
        replies,
        // Constellation's count over the whole thread, so it can exceed
        // `replies.length`: replies we filtered and replies past the fetch cap
        // are both counted there.
        total: replyPage?.total ?? replies.length,
        // The discussion resolved, so the page has something to draw even if
        // the reply listing did not answer. That is reported honestly rather
        // than as an empty thread.
        indexAvailable: replyPage !== null,
      },
      replyPage !== null ? CACHE_CONTROL : 'no-store',
    );
  } catch (error) {
    console.error('feedback thread failed:', error instanceof Error ? error.message : error);
    return answer(unavailable());
  } finally {
    clearTimeout(timer);
  }
}

function unavailable(): ThreadResponse {
  return { discussion: null, replies: [], total: 0, indexAvailable: false };
}

function answer(body: ThreadResponse, cacheControl = 'no-store') {
  return NextResponse.json(body, { headers: { 'Cache-Control': cacheControl } });
}

function badRequest(error: string) {
  return NextResponse.json({ error }, { status: 400, headers: { 'Cache-Control': 'no-store' } });
}
