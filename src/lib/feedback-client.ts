/**
 * Writing to the feedback board, from the browser, into the user's own repo.
 *
 * The same arrangement as `lib/api-client.ts` and for the same reason: there is
 * no write endpoint in this codebase. A suggestion, a vote and a reply are all
 * records the signer creates in their own repository with their own
 * credentials, so this file builds an `@atproto/api` Agent from the OAuth
 * session and calls `createRecord`, `putRecord` and `deleteRecord` against
 * whichever PDS that session belongs to. Nothing here touches a server of ours,
 * and there is nothing here to rate-limit, attack or take down.
 *
 * It is a separate module from `api-client.ts` rather than a section of it
 * because of what that file's own header warns about: it imports the atproto
 * SDK at module scope, so anything importing a single constant from it drags
 * ~130 kB into the bundle of every route that does so. The feedback pages are
 * the only routes that need these functions, and only after somebody presses
 * something, so they are behind their own `await import()` and their own file.
 *
 * ## What is deliberately *not* here
 *
 * No content filter. Same reasoning as `createReply` in `api-client.ts`, and it
 * matters more here: this writes to the user's own PDS with the user's own
 * credentials, so it is not a gate anybody has to come through. The identical
 * record can be written with `curl`, or from userinput.app, and Constellation
 * will index it and `/api/feedback/board` will find it. Filtering here would
 * stop only the people who were not trying, while making the real gate look
 * optional. The real gate is the read path — `toBoardItem` in
 * `lib/feedback-server.ts` — which is where every word this site renders
 * actually passes. The checks below are UX: an empty title, or a body the PDS
 * would refuse for length.
 */

import { Agent } from '@atproto/api';
import { OAuthSession } from '@atproto/oauth-client-browser';
import { SCOPE_UPGRADE_REQUIRED } from './scope-error';
import {
  DISCUSSION_NSID,
  DOWNVOTE_NSID,
  FEEDBACK_REPLY_NSID,
  LIMITS,
  SPACE_NSID,
  STATUS_NSID,
  UPVOTE_NSID,
  parseUri,
  withinLimit,
  type Ref,
  type SpaceTag,
  type StatusState,
} from './userinput';
import { BOARD_OWNER_DID } from './feedback';

export { SCOPE_UPGRADE_REQUIRED } from './scope-error';

/** Which way a vote points, or that there isn't one. */
export type VoteDirection = 'up' | 'down' | null;

function assertBrowser(): void {
  if (typeof window === 'undefined') {
    throw new Error('The feedback write path can only be used in a browser');
  }
}

/**
 * Does this failure look like the PDS refusing the write for lack of scope?
 *
 * Deliberately loose, and copied in spirit from `looksLikeScopeRefusal` in
 * api-client.ts, which has the long version: there is no single stable error
 * code for this across PDS implementations, and the two mistakes cost very
 * different amounts. A false positive tells somebody to sign out and back in
 * when their problem was something else, which is annoying and often works
 * anyway. A false negative shows a stack trace to every pre-existing user the
 * first time they press a vote button, with no hint of the remedy — and
 * *every* user is pre-existing with respect to the feedback grants, because
 * this feature is newer than every session in the wild.
 */
function looksLikeScopeRefusal(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const e = error as { status?: unknown; error?: unknown; message?: unknown };

  const text = [e.error, e.message]
    .filter((part): part is string => typeof part === 'string')
    .join(' ')
    .toLowerCase();

  if (text.includes('scope')) return true;

  const status = typeof e.status === 'number' ? e.status : 0;
  if (status !== 400 && status !== 401 && status !== 403) return false;
  return /permission|not allowed|forbidden|unauthori[sz]ed|insufficient|invalid.?token/.test(text);
}

/** Rethrow, turning a scope refusal into the message the pages know about. */
function rethrowWrite(error: unknown): never {
  if (looksLikeScopeRefusal(error)) throw new Error(SCOPE_UPGRADE_REQUIRED);
  throw error;
}

/* -------------------------------------------------------------------------
 * Suggestions
 * ---------------------------------------------------------------------- */

/**
 * File a suggestion on a board.
 *
 * `space` is a full strongRef and not just a URI, because that is what the
 * lexicon asks for and the `cid` is load-bearing: it pins which *version* of
 * the space record this was filed against, so a board whose tag list later
 * changes still has a record of what the tags were when somebody chose one. The
 * caller gets it from `/api/feedback/board`, which reads it out of the owner's
 * repo — so it is always current rather than something this file has to
 * re-resolve.
 *
 * Tags are filtered to the ones the space declares rather than passed through.
 * A tag the board does not offer is not a category, it is a string that will
 * render as a chip nobody can filter by; and the filter is here rather than in
 * the composer so that a stale open tab cannot file against a vocabulary that
 * has since been edited.
 */
export async function createDiscussion(
  session: OAuthSession,
  opts: { space: Ref; title: string; body?: string; tags?: readonly string[]; allowedTags?: readonly SpaceTag[] },
): Promise<{ uri: string; cid: string }> {
  assertBrowser();

  const title = opts.title.trim();
  if (!title) throw new Error('A suggestion needs a title.');
  if (!withinLimit(title, LIMITS.discussionTitle)) {
    throw new Error(`Keep the title to ${LIMITS.discussionTitle.graphemes} characters or fewer.`);
  }

  const body = opts.body?.trim() ?? '';
  if (body && !withinLimit(body, LIMITS.discussionBody)) {
    throw new Error('That is longer than a record can hold. Try trimming it.');
  }

  const allowed = opts.allowedTags?.map((tag) => tag.value);
  const tags = [...new Set(opts.tags ?? [])]
    .filter((tag) => !allowed || allowed.includes(tag))
    .slice(0, LIMITS.discussionTags);

  const record = {
    $type: DISCUSSION_NSID,
    space: { uri: opts.space.uri, cid: opts.space.cid },
    title,
    // Omitted rather than written empty, for every optional field here and
    // below. A record with `body: ""` is a different record from one with no
    // body, and the difference shows up as an empty paragraph on every client
    // that renders the field it was told exists.
    ...(body ? { body } : {}),
    ...(tags.length > 0 ? { tags } : {}),
    createdAt: new Date().toISOString(),
  };

  try {
    const result = await new Agent(session).com.atproto.repo.createRecord({
      repo: session.sub,
      collection: DISCUSSION_NSID,
      record,
    });
    return { uri: result.data.uri, cid: result.data.cid };
  } catch (error) {
    console.error('Failed to file a suggestion:', error);
    rethrowWrite(error);
  }
}

/**
 * Withdraw a suggestion. `uri` must be one of the caller's own.
 *
 * `repo` comes from the URI rather than from `session.sub`, so a stale URI
 * belonging to somebody else fails at the PDS — which refuses writes outside
 * the authenticated repo — instead of deleting a same-rkey record out of the
 * caller's own. The collection is asserted for the reason `repoTarget`'s
 * `expectedCollection` exists in api-client: `deleteRecord` does not care what
 * it is pointed at, and the other at:// URIs on a feedback page are a reply, a
 * vote and the space itself.
 */
export async function deleteDiscussion(session: OAuthSession, uri: string): Promise<void> {
  await deleteOwn(session, uri, DISCUSSION_NSID);
}

/* -------------------------------------------------------------------------
 * Votes
 * ---------------------------------------------------------------------- */

/**
 * Vote on a suggestion, change a vote, or take one back.
 *
 * The whole of the rkey rule in one function. A vote record's key is its
 * subject's key (see `VOTE_RKEY_RULE`), so:
 *
 *   - Casting is `putRecord`, not `createRecord`. Pressing the button twice
 *     writes the same record twice rather than making two votes, and there is
 *     no "have I already voted" round trip in this path at all.
 *   - Changing sides is a write to one collection and a delete from the other,
 *     in that order. Write-then-delete rather than delete-then-write because
 *     the failure modes are not symmetric: if the second step fails, this order
 *     leaves the user holding both votes, which nets to zero and is visibly
 *     wrong the next time the page loads, while the other order leaves them
 *     holding none and looks exactly like a vote that silently did not happen.
 *   - Taking a vote back is two deletes, one of which is a no-op. Deleting a
 *     record that is not there is not an error on any PDS, and asking first
 *     would be a round trip to save a request that costs nothing.
 *
 * Returns the direction now held, so a caller that applied an optimistic update
 * can confirm rather than guess.
 */
export async function castVote(
  session: OAuthSession,
  opts: { subject: Ref; direction: VoteDirection },
): Promise<VoteDirection> {
  assertBrowser();

  const parsed = parseUri(opts.subject.uri);
  if (!parsed || parsed.collection !== DISCUSSION_NSID) {
    throw new Error('A vote has to name a suggestion.');
  }
  if (!opts.subject.cid) {
    // A strongRef with no cid is not something to write: the cid is what lets a
    // reader tell the record we meant from a later edit of it. The board hands
    // one down with every item, so an empty one means a caller built a ref by
    // hand rather than that the record has none.
    throw new Error('The suggestion is missing a cid.');
  }

  const agent = new Agent(session);
  const rkey = parsed.rkey;
  const keep = opts.direction === 'up' ? UPVOTE_NSID : opts.direction === 'down' ? DOWNVOTE_NSID : null;
  const drop = opts.direction === 'up' ? DOWNVOTE_NSID : opts.direction === 'down' ? UPVOTE_NSID : null;

  try {
    if (keep) {
      await agent.com.atproto.repo.putRecord({
        repo: session.sub,
        collection: keep,
        rkey,
        record: {
          $type: keep,
          subject: { uri: opts.subject.uri, cid: opts.subject.cid },
          createdAt: new Date().toISOString(),
        },
      });
    }

    for (const collection of drop ? [drop] : [UPVOTE_NSID, DOWNVOTE_NSID]) {
      // Swallowed individually: the common case is deleting a vote that was
      // never cast, which is a 200 on most PDSes and a "record not found" on
      // some. Neither is a reason to tell somebody their vote failed.
      await agent.com.atproto.repo
        .deleteRecord({ repo: session.sub, collection, rkey })
        .catch(() => {});
    }

    return opts.direction;
  } catch (error) {
    console.error('Failed to cast a vote:', error);
    rethrowWrite(error);
  }
}

/**
 * Which suggestions the signed-in user has already voted on, from their own
 * repo.
 *
 * This is why the vote buttons do not flicker. Constellation lags the firehose
 * by seconds, so immediately after voting the backlink index still reports
 * nothing, and a page that trusted the counts would show the button un-pressed
 * for the person who just pressed it. Their own PDS is authoritative and
 * immediate — and it is the same reasoning, and the same shape, as
 * `listMyReactions` in api-client.ts.
 *
 * Keyed by *subject URI* rather than by rkey. The rkey is what the records are
 * filed under and is not enough on its own to identify a suggestion, since it
 * is only unique within one repo; the subject URI in the record body is the
 * whole answer, and reading it also catches a vote written by some other client
 * that did not follow the rkey rule.
 */
export async function listMyVotes(session: OAuthSession): Promise<Map<string, VoteDirection>> {
  assertBrowser();

  const agent = new Agent(session);
  const votes = new Map<string, VoteDirection>();

  /** Ten pages of 100 is a thousand votes, which is plenty to answer "have I
   *  voted on anything on this screen" and bounds the work for the one person
   *  who will eventually vote on everything. */
  const PAGE_LIMIT = 100;
  const MAX_PAGES = 10;

  for (const [collection, direction] of [
    [UPVOTE_NSID, 'up'],
    [DOWNVOTE_NSID, 'down'],
  ] as const) {
    let cursor: string | undefined;

    for (let page = 0; page < MAX_PAGES; page += 1) {
      let data;
      try {
        ({ data } = await agent.com.atproto.repo.listRecords({
          repo: session.sub,
          collection,
          limit: PAGE_LIMIT,
          cursor,
        }));
      } catch (error) {
        // A read failing costs the button its pressed state until Constellation
        // catches up, which is a second or two. Not worth raising a scope
        // prompt over, and not worth losing the other collection's answers to
        // — the same call this app already makes for a failed preferences read.
        console.info('Could not list votes:', error);
        break;
      }

      for (const record of data.records) {
        const value = record.value as { subject?: { uri?: unknown } } | null;
        const uri = value?.subject?.uri;
        // Last one wins where a repo somehow holds both directions for one
        // subject. It should not — `castVote` deletes the other side — but a
        // half-completed switch is precisely the state this function exists to
        // report honestly, and the alternative is `undefined`.
        if (typeof uri === 'string' && parseUri(uri)) votes.set(uri, direction);
      }

      if (!data.cursor || data.cursor === cursor) break;
      cursor = data.cursor;
    }
  }

  return votes;
}

/* -------------------------------------------------------------------------
 * Replies
 * ---------------------------------------------------------------------- */

/**
 * Reply to a suggestion, or to another reply.
 *
 * `subject` is always the discussion and `parent` is whatever is being answered
 * — the same two-pointer shape `im.flushing.reply` uses, and for the same
 * reason: `subject` is what one Constellation query turns into an entire
 * thread, while `parent` is what the nesting is rebuilt from. Unlike that
 * lexicon, `parent` is optional here and its absence means "answering the
 * discussion", so a top-level reply omits it rather than pointing it at the
 * subject.
 */
export async function createFeedbackReply(
  session: OAuthSession,
  opts: { subject: Ref; parent?: Ref | null; body: string },
): Promise<{ uri: string; cid: string }> {
  assertBrowser();

  const parsed = parseUri(opts.subject.uri);
  if (!parsed || parsed.collection !== DISCUSSION_NSID) {
    throw new Error('A reply has to name a suggestion.');
  }

  const body = opts.body.trim();
  if (!body) throw new Error('A reply needs something in it.');
  if (!withinLimit(body, LIMITS.replyBody)) {
    throw new Error('That is longer than a record can hold. Try trimming it.');
  }

  // A parent that is not a reply would orphan the nesting: the thread builder
  // looks its parent up among the replies on the page, and a parent naming
  // something else is never found there. Dropped rather than rejected — the
  // reply is still a reply to the discussion, which is where an orphan lands
  // anyway.
  const parentParsed = opts.parent ? parseUri(opts.parent.uri) : null;
  const parent =
    opts.parent && parentParsed?.collection === FEEDBACK_REPLY_NSID && opts.parent.cid
      ? { uri: opts.parent.uri, cid: opts.parent.cid }
      : null;

  const record = {
    $type: FEEDBACK_REPLY_NSID,
    subject: { uri: opts.subject.uri, cid: opts.subject.cid },
    ...(parent ? { parent } : {}),
    body,
    createdAt: new Date().toISOString(),
  };

  try {
    const result = await new Agent(session).com.atproto.repo.createRecord({
      repo: session.sub,
      collection: FEEDBACK_REPLY_NSID,
      record,
    });
    return { uri: result.data.uri, cid: result.data.cid };
  } catch (error) {
    console.error('Failed to reply:', error);
    rethrowWrite(error);
  }
}

/** Delete a reply. `uri` must be one of the caller's own. */
export async function deleteFeedbackReply(session: OAuthSession, uri: string): Promise<void> {
  await deleteOwn(session, uri, FEEDBACK_REPLY_NSID);
}

/* -------------------------------------------------------------------------
 * The owner's side
 *
 * Two functions only the site's account ever calls, and both refuse to run as
 * anybody else. That check is not the security boundary — a PDS will not let
 * anyone write to a repo that is not theirs, so the boundary is already there
 * and was never ours. It is here for the reason `assertAdmin` gives in
 * api-client.ts: a UI bug that rendered /admin to the wrong account would
 * otherwise write a *claim about somebody else's suggestion* into a stranger's
 * repo, where it would be inert, permanent, public and signed by somebody who
 * did not make it.
 * ---------------------------------------------------------------------- */

function assertOwner(session: OAuthSession): void {
  if (session.sub !== BOARD_OWNER_DID) {
    throw new Error('Only the Flushes account can run the feedback board.');
  }
}

/**
 * Create the board, or edit it.
 *
 * `rkey` absent means create — the PDS assigns a TID, which is what the lexicon
 * asks for — and present means replace that record. /admin never calls the
 * first form while a space already exists; see the panel for why, and
 * `SPACE_TIE_BREAK` in lib/feedback for what happens if one is created some
 * other way.
 */
export async function putSpace(
  session: OAuthSession,
  opts: { rkey?: string; name: string; description?: string; tags: readonly SpaceTag[]; createdAt?: string },
): Promise<{ uri: string; cid: string }> {
  assertBrowser();
  assertOwner(session);

  const name = opts.name.trim();
  if (!name) throw new Error('The board needs a name.');
  if (!withinLimit(name, LIMITS.spaceName)) {
    throw new Error(`Keep the name to ${LIMITS.spaceName.graphemes} characters or fewer.`);
  }

  const description = opts.description?.trim() ?? '';
  if (description && !withinLimit(description, LIMITS.spaceDescription)) {
    throw new Error(`Keep the description to ${LIMITS.spaceDescription.graphemes} characters or fewer.`);
  }

  const tags = opts.tags
    .map((tag) => ({ value: tag.value.trim(), label: tag.label.trim() || tag.value.trim() }))
    .filter((tag) => tag.value)
    .slice(0, LIMITS.spaceTags);

  const record = {
    $type: SPACE_NSID,
    name,
    ...(description ? { description } : {}),
    ...(tags.length > 0 ? { tags } : {}),
    // Preserved on an edit rather than restamped. `createdAt` means when the
    // board opened, and changing the tag list is not the board opening again.
    createdAt: opts.createdAt ?? new Date().toISOString(),
  };

  try {
    const agent = new Agent(session);
    const result = opts.rkey
      ? await agent.com.atproto.repo.putRecord({
          repo: session.sub,
          collection: SPACE_NSID,
          rkey: opts.rkey,
          record,
        })
      : await agent.com.atproto.repo.createRecord({
          repo: session.sub,
          collection: SPACE_NSID,
          record,
        });
    return { uri: result.data.uri, cid: result.data.cid };
  } catch (error) {
    console.error('Failed to write the feedback space:', error);
    rethrowWrite(error);
  }
}

/**
 * Say something official about a suggestion.
 *
 * `createRecord`, not `putRecord` at a fixed key: the lexicon is explicit that
 * the newest `createdAt` wins and that the whole set is the history, so a
 * status that replaced its predecessor would erase the record of having said
 * something else first. On a board where somebody was told "planned" and later
 * told "not doing this", that history is the most useful thing on the page.
 */
export async function setStatus(
  session: OAuthSession,
  opts: { subject: Ref; state: StatusState; note?: string; duplicateOf?: Ref | null },
): Promise<{ uri: string; cid: string }> {
  assertBrowser();
  assertOwner(session);

  const parsed = parseUri(opts.subject.uri);
  if (!parsed || parsed.collection !== DISCUSSION_NSID) {
    throw new Error('A status has to name a suggestion.');
  }

  const note = opts.note?.trim() ?? '';
  if (note && !withinLimit(note, LIMITS.statusNote)) {
    throw new Error(`Keep the note to ${LIMITS.statusNote.graphemes} characters or fewer.`);
  }

  const record = {
    $type: STATUS_NSID,
    subject: { uri: opts.subject.uri, cid: opts.subject.cid },
    state: opts.state,
    ...(note ? { note } : {}),
    // Only meaningful on a duplicate, and only when it points at a suggestion.
    ...(opts.state === 'duplicate' && opts.duplicateOf
      ? { duplicateOf: { uri: opts.duplicateOf.uri, cid: opts.duplicateOf.cid } }
      : {}),
    createdAt: new Date().toISOString(),
  };

  try {
    const result = await new Agent(session).com.atproto.repo.createRecord({
      repo: session.sub,
      collection: STATUS_NSID,
      record,
    });
    return { uri: result.data.uri, cid: result.data.cid };
  } catch (error) {
    console.error('Failed to set a status:', error);
    rethrowWrite(error);
  }
}

/* -------------------------------------------------------------------------
 * Shared
 * ---------------------------------------------------------------------- */

/** Delete one of the caller's own records, asserting which collection it is in. */
async function deleteOwn(
  session: OAuthSession,
  uri: string,
  collection: string,
): Promise<void> {
  assertBrowser();

  const parsed = parseUri(uri);
  if (!parsed) throw new Error('Invalid record URI format');
  if (parsed.collection !== collection) {
    throw new Error(`Expected a ${collection} record, got ${parsed.collection}`);
  }

  try {
    await new Agent(session).com.atproto.repo.deleteRecord({
      repo: parsed.repo,
      collection,
      rkey: parsed.rkey,
    });
  } catch (error) {
    console.error(`Failed to delete a ${collection} record:`, error);
    rethrowWrite(error);
  }
}
