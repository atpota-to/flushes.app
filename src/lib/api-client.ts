import { OAuthSession } from '@atproto/oauth-client-browser';
import { Agent } from '@atproto/api';
import { toFlushEmoji } from './flush-emoji';
import { toReactionEmoji } from './reaction-emoji';
import { parseAtUri } from './types/flush';
import type {
  HydratedReaction,
  ReactionRecord,
  ReplyRecord,
  StrongRef,
} from './types/interactions';
import { FLUSHING_NSID, REACTION_NSID, REPLY_NSID } from './oauth/scopes';

// API client for OAuth session using @atproto/api Agent
//
// Note on `agent.api.com.atproto...` vs `agent.com.atproto...` below: `Agent`
// declares `get api(): this`, so the two spellings are the same object and the
// older `.api.` form is a deprecated self-alias. New code uses the short form.

/**
 * Split an at:// URI into the three arguments every com.atproto.repo method
 * takes, optionally asserting which collection it must belong to.
 *
 * The delete and update paths below used to do this by hand, with
 * `uri.replace('at://', '').split('/')` and a length check. Two problems that
 * `parseAtUri` does not have: `replace` without a leading-anchor strips the
 * first `at://` from *anywhere* in the string rather than requiring it at the
 * front, and a length-3 check still accepts empty segments, so
 * `at://did:plc:x//rkey` parsed "successfully" into a request with an empty
 * collection. One parser, in `types/flush.ts`, used everywhere.
 *
 * `expectedCollection` exists because the reaction and reply deletes take a
 * URI straight from UI state. Without the assertion, a component that mixed up
 * two variables could hand a flush URI to `deleteReaction` and silently delete
 * the flush — deleteRecord does not care what collection it is pointed at.
 */
function repoTarget(
  uri: string,
  expectedCollection?: string,
): { repo: string; collection: string; rkey: string } {
  const parsed = parseAtUri(uri);
  if (!parsed) {
    throw new Error('Invalid record URI format');
  }
  if (expectedCollection && parsed.collection !== expectedCollection) {
    throw new Error(
      `Expected an ${expectedCollection} record, got ${parsed.collection}`,
    );
  }
  return parsed;
}

// Create a post using the OAuth session with @atproto/api Agent
export async function createPost(session: OAuthSession, options: {
  /** The status text on its own. Do not append the emoji — pass it separately. */
  text: string;
  emoji: string;
  langs?: string[];
  createdAt?: string;
}) {
  // Ensure we're on the client side
  if (typeof window === 'undefined') {
    throw new Error('API client can only be used on the client side');
  }

  try {
    console.log('Creating post with session:', session.sub);

    // Create an Agent instance using the OAuth session
    const agent = new Agent(session);

    // The emoji is passed in, not recovered from the text.
    //
    // This used to concatenate `${text} ${emoji}` at the call site and then
    // search the combined string for any known emoji, iterating the list
    // sorted by *string length* rather than by position in the text. So a user
    // who picked 💩 and typed text containing 🚽 got 🚽 stored as their emoji
    // and 💩 left stranded mid-sentence, with .replace() stripping the first
    // occurrence from wherever it appeared. Every consumer then indexed the
    // wrong emoji.
    const emoji = toFlushEmoji(options.emoji);
    const cleanText = options.text.trim();

    // Create a record directly using the Agent, following the cred.blue pattern
    const flushRecord = {
      $type: 'im.flushing.right.now',
      text: cleanText,
      emoji: emoji,
      createdAt: options.createdAt || new Date().toISOString(),
    };

    console.log('Creating flush record:', flushRecord);

    // Use the agent to create the record directly in the user's PDS
    const result = await agent.api.com.atproto.repo.createRecord({
      repo: session.sub, // Use the user's DID
      collection: 'im.flushing.right.now',
      record: flushRecord,
    });

    console.log('Post created successfully:', result);
    return result;
  } catch (error) {
    console.error('Failed to create post:', error);
    throw error;
  }
}

// Delete a flush record
export async function deleteFlushRecord(session: OAuthSession, recordUri: string) {
  if (typeof window === 'undefined') {
    throw new Error('API client can only be used on the client side');
  }

  try {
    console.log('Deleting flush record:', recordUri);

    // Create an Agent instance using the OAuth session
    const agent = new Agent(session);

    // Parse the AT URI to extract repo, collection, and rkey
    // Format: at://did:plc:xxx/collection.name/rkey
    const { repo, collection, rkey } = repoTarget(recordUri);

    console.log('Deleting record:', { repo, collection, rkey });

    // Delete the record
    const result = await agent.api.com.atproto.repo.deleteRecord({
      repo,
      collection,
      rkey
    });

    console.log('Record deleted successfully');
    return result;
  } catch (error) {
    console.error('Failed to delete record:', error);
    throw error;
  }
}

// Update a flush record using putRecord
export async function updateFlushRecord(
  session: OAuthSession,
  recordUri: string,
  text: string,
  emoji: string,
  originalCreatedAt?: string
) {
  if (typeof window === 'undefined') {
    throw new Error('API client can only be used on the client side');
  }

  try {
    console.log('Updating flush record:', recordUri);

    // Create an Agent instance using the OAuth session
    const agent = new Agent(session);

    // Parse the AT URI
    const { repo, collection, rkey } = repoTarget(recordUri);

    console.log('Updating record:', { repo, collection, rkey });

    // Create the updated record
    const updatedRecord = {
      $type: 'im.flushing.right.now',
      text,
      emoji,
      createdAt: originalCreatedAt || new Date().toISOString(),
    };

    console.log('Updated record data:', updatedRecord);

    // Update the record using putRecord
    const result = await agent.api.com.atproto.repo.putRecord({
      repo,
      collection,
      rkey,
      record: updatedRecord
    });

    console.log('Record updated successfully');
    return result;
  } catch (error) {
    console.error('Failed to update record:', error);
    throw error;
  }
}

/* -------------------------------------------------------------------------
 * Reactions and replies
 * ---------------------------------------------------------------------- */

/**
 * Thrown (as a plain `Error` with exactly this message) when a write is
 * refused because the session predates the wider scope.
 *
 * `src/lib/oauth/scopes.ts` gained `repo:im.flushing.reaction` and
 * `repo:im.flushing.reply`, but a grant is fixed at authorization time — every
 * session issued before that change carries the old, flush-only scope, and
 * refreshing it does not widen it. Those users are signed in and look fine
 * right up until their first reaction, which the PDS rejects. The only fix is
 * a fresh authorization, so the UI turns this message into "Sign out and back
 * in to enable reactions" rather than showing a raw XRPC error.
 */
export const SCOPE_UPGRADE_REQUIRED = 'SCOPE_UPGRADE_REQUIRED';

/**
 * Does this failure look like the PDS refusing the write for lack of scope?
 *
 * Detection is deliberately loose. There is no single stable error code for
 * this across PDS implementations and atproto versions — it has surfaced as
 * `InvalidToken`, `InvalidRequest` and bare `Forbidden`, with the useful part
 * only in the human-readable message — and the cost of the two mistakes is
 * very asymmetric. A false positive tells someone to sign out and back in when
 * their real problem was something else, which is annoying but harmless and
 * often works anyway. A false negative shows a stack-trace-flavoured error to
 * every pre-existing user on their first reaction, with no hint of the remedy.
 *
 * So: any mention of "scope" counts on its own, and the softer words only
 * count alongside a status that means "I understood you and said no".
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
  return /permission|not allowed|forbidden|unauthori[sz]ed|insufficient|invalid.?token/.test(
    text,
  );
}

/** Rethrow, converting a scope refusal into the message the UI knows about. */
function rethrowWrite(error: unknown): never {
  if (looksLikeScopeRefusal(error)) {
    throw new Error(SCOPE_UPGRADE_REQUIRED);
  }
  throw error;
}

/** The lexicon's `maxGraphemes` for `im.flushing.reply.text`. */
export const MAX_REPLY_GRAPHEMES = 240;

/**
 * The lexicon's `maxLength` for the same field. Lexicon `maxLength` counts
 * UTF-8 *bytes*, not characters, and the two limits are not redundant: 240
 * graphemes of family-emoji ZWJ sequences is comfortably over 1000 bytes, so a
 * reply can satisfy the grapheme cap and still be rejected by a PDS that
 * validates the record. Checking both here means the user finds out in the
 * composer instead of after pressing send.
 */
const MAX_REPLY_BYTES = 1000;

/**
 * A segmenter is stateless and creating one is not free, so it is built once.
 * `Intl.Segmenter` is missing on older Safari and on Firefox before 125; the
 * fallback counts code points, which is still strictly better than `.length`
 * (it at least keeps a non-BMP emoji as one unit) even though it over-counts
 * ZWJ sequences and combining marks.
 */
const graphemeSegmenter =
  typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function'
    ? new Intl.Segmenter(undefined, { granularity: 'grapheme' })
    : null;

/**
 * Count user-perceived characters.
 *
 * The flush composer caps its text with `String.length`, which counts UTF-16
 * code units: 🚽 costs 2 and 👨‍👩‍👧‍👦 costs 11, so an emoji-heavy status hits the
 * limit at a fraction of the advertised length. That is a known bug (see
 * TODO.md) and is not reproduced here — `maxGraphemes` in the lexicon means
 * graphemes, and this is what counts them.
 *
 * Exported so the reply composer displays the same number this function will
 * enforce; a counter that disagrees with the validator is its own bug.
 */
export function countGraphemes(text: string): number {
  if (graphemeSegmenter) {
    return Array.from(graphemeSegmenter.segment(text)).length;
  }
  return Array.from(text).length;
}

/**
 * Validate one end of a reply's `replyRef`, or the subject of a reaction, and
 * fill in its `cid` if the caller does not have one.
 *
 * Both fields are `com.atproto.repo.strongRef`, and both are read back by
 * Constellation as an exact string match on `.reply.root.uri` / `.subject.uri`.
 * A malformed URI here does not fail loudly — it produces a record that is
 * written successfully and then never appears in any thread or count, because
 * nothing queries for that string. Checking at write time is the only place
 * the mistake is still cheap.
 *
 * The `cid` is the half that cannot simply be rejected. Jetstream's commit
 * messages do not always carry one, so `src/lib/useFlushStream.ts` builds live
 * feed rows with `cid: commit.cid ?? ''` — which means the flush that just
 * arrived in the feed, the one people actually react to, reached this function
 * with an empty cid and got an exception instead of a reaction. Refusing was
 * the wrong trade: the cid is a fact about a public record, so we can go and
 * look it up. One `getRecord` against the flush's own repo, only on the empty
 * path, and the throw is kept for the case where that lookup fails too — a
 * strongRef with no cid is not something to write, since it is what lets a
 * reader tell the record we meant from a later edit of it.
 */
async function resolvedRef(
  agent: Agent,
  ref: StrongRef,
  label: string,
  allowedCollections: readonly string[],
): Promise<StrongRef> {
  const parsed = parseAtUri(ref.uri);
  if (!parsed || !allowedCollections.includes(parsed.collection)) {
    throw new Error(
      `${label} must be an at:// URI in ${allowedCollections.join(' or ')}`,
    );
  }
  if (typeof ref.cid === 'string' && ref.cid.length > 0) {
    return { uri: ref.uri, cid: ref.cid };
  }

  let resolved: string | undefined;
  try {
    const { data } = await agent.com.atproto.repo.getRecord({
      repo: parsed.repo,
      collection: parsed.collection,
      rkey: parsed.rkey,
    });
    resolved = data.cid;
  } catch (error) {
    console.error(`Failed to resolve a cid for ${label}:`, error);
  }

  if (typeof resolved !== 'string' || resolved.length === 0) {
    throw new Error(`${label} is missing a cid`);
  }
  return { uri: ref.uri, cid: resolved };
}

/**
 * React to a flush.
 *
 * One record per reaction, in the reacting user's own repo — there is no
 * server here to hold a join table, and the reaction has to live somewhere the
 * reactor controls so that deleting it is something they can actually do.
 * Reactions are discovered by Constellation walking `.subject.uri` backwards;
 * see `src/lib/constellation.ts`.
 */
export async function createReaction(
  session: OAuthSession,
  opts: { subject: StrongRef; emoji: string },
): Promise<{ uri: string; cid: string }> {
  if (typeof window === 'undefined') {
    throw new Error('API client can only be used on the client side');
  }

  const agent = new Agent(session);
  const subject = await resolvedRef(agent, opts.subject, 'subject', [FLUSHING_NSID]);

  // Narrowed rather than validated-and-rejected: an unrecognised emoji falls
  // back to 🚽 instead of throwing, because the eight options come from our own
  // UI and a mismatch means the palette drifted, not that the user did
  // anything wrong. Read paths drop unknown emoji; the write path substitutes.
  const record: ReactionRecord = {
    $type: REACTION_NSID,
    subject,
    emoji: toReactionEmoji(opts.emoji),
    createdAt: new Date().toISOString(),
  };

  try {
    const result = await agent.com.atproto.repo.createRecord({
      repo: session.sub,
      collection: REACTION_NSID,
      record,
    });
    return { uri: result.data.uri, cid: result.data.cid };
  } catch (error) {
    console.error('Failed to create reaction:', error);
    rethrowWrite(error);
  }
}

/** Take a reaction back. `reactionUri` must be one of the caller's own. */
export async function deleteReaction(
  session: OAuthSession,
  reactionUri: string,
): Promise<void> {
  if (typeof window === 'undefined') {
    throw new Error('API client can only be used on the client side');
  }

  const agent = new Agent(session);
  const { repo, rkey } = repoTarget(reactionUri, REACTION_NSID);

  try {
    // `repo` comes from the URI rather than from `session.sub` so that a stale
    // URI belonging to someone else fails at the PDS (which refuses writes
    // outside the authenticated repo) instead of deleting a same-rkey record
    // from the caller's own repo.
    await agent.com.atproto.repo.deleteRecord({
      repo,
      collection: REACTION_NSID,
      rkey,
    });
  } catch (error) {
    console.error('Failed to delete reaction:', error);
    rethrowWrite(error);
  }
}

/**
 * Reply to a flush, or to another reply.
 *
 * `root` is always the original flush and `parent` is whatever is being
 * replied to — the same two-pointer shape as `app.bsky.feed.post#replyRef`,
 * and for the same reason: `root` lets one Constellation query return an
 * entire thread, while `parent` is what the nesting is rebuilt from.
 *
 * Note what is deliberately *not* here: `containsBannedWords`. Its absence is a
 * decision, not an oversight. This function writes to the user's own PDS with
 * the user's own credentials, so it is not a gate anyone has to come through —
 * anyone can write the identical record with `curl`, or any other atproto
 * client, and Constellation will index it and our thread route will find it.
 * Filtering here would only stop the people who were not trying, while making
 * the real gate look optional. The enforcement point is the read path:
 * `src/app/api/flush/replies/route.ts` drops banned text and sanitises the
 * rest, which is where every reply this site renders actually passes through.
 * The checks below are UX (an empty or over-long reply the PDS would reject),
 * not moderation.
 */
export async function createReply(
  session: OAuthSession,
  opts: { text: string; emoji?: string; root: StrongRef; parent: StrongRef },
): Promise<{ uri: string; cid: string }> {
  if (typeof window === 'undefined') {
    throw new Error('API client can only be used on the client side');
  }

  const agent = new Agent(session);

  const text = opts.text.trim();
  if (text.length === 0) {
    throw new Error('Reply text is required');
  }
  if (countGraphemes(text) > MAX_REPLY_GRAPHEMES) {
    throw new Error(`Reply must be ${MAX_REPLY_GRAPHEMES} characters or fewer`);
  }
  if (new TextEncoder().encode(text).length > MAX_REPLY_BYTES) {
    throw new Error('Reply is too long');
  }

  // A root that is not a flush would orphan the whole thread: the replies route
  // queries Constellation for `.reply.root.uri` equal to the flush URI, so a
  // reply rooted anywhere else is unreachable from the flush it belongs to.
  //
  // A top-level reply passes the same flush as both root and parent, so the two
  // are resolved in sequence and the second reuses the first when the URIs
  // match — otherwise the commonest reply of all would pay two `getRecord`
  // lookups to answer one question.
  const root = await resolvedRef(agent, opts.root, 'root', [FLUSHING_NSID]);
  const parent =
    opts.parent.uri === root.uri
      ? { uri: root.uri, cid: root.cid }
      : await resolvedRef(agent, opts.parent, 'parent', [FLUSHING_NSID, REPLY_NSID]);

  // `emoji` is optional in the lexicon and stays absent when not supplied.
  // Running an omitted value through `toReactionEmoji` would stamp 🚽 onto
  // every plain reply, which is a different record from the one the user wrote.
  const record: ReplyRecord = {
    $type: REPLY_NSID,
    text,
    reply: { root, parent },
    createdAt: new Date().toISOString(),
    ...(opts.emoji ? { emoji: toReactionEmoji(opts.emoji) } : {}),
  };

  try {
    const result = await agent.com.atproto.repo.createRecord({
      repo: session.sub,
      collection: REPLY_NSID,
      record,
    });
    return { uri: result.data.uri, cid: result.data.cid };
  } catch (error) {
    console.error('Failed to create reply:', error);
    rethrowWrite(error);
  }
}

/** Delete a reply. `replyUri` must be one of the caller's own. */
export async function deleteReply(
  session: OAuthSession,
  replyUri: string,
): Promise<void> {
  if (typeof window === 'undefined') {
    throw new Error('API client can only be used on the client side');
  }

  const agent = new Agent(session);
  const { repo, rkey } = repoTarget(replyUri, REPLY_NSID);

  try {
    await agent.com.atproto.repo.deleteRecord({
      repo,
      collection: REPLY_NSID,
      rkey,
    });
  } catch (error) {
    console.error('Failed to delete reply:', error);
    rethrowWrite(error);
  }
}

/**
 * Read one `im.flushing.reaction` value out of a `listRecords` response.
 *
 * `listRecords` types `value` as `{}` because a repo can hold anything under
 * any NSID — including records written by some other client, or by a version
 * of this one that no longer exists. Everything below is therefore checked
 * rather than asserted.
 */
function readReactionValue(
  value: unknown,
): { emoji: string; subjectUri: string; createdAt: string } | null {
  if (typeof value !== 'object' || value === null) return null;
  const v = value as { emoji?: unknown; subject?: unknown; createdAt?: unknown };

  if (typeof v.subject !== 'object' || v.subject === null) return null;
  const subjectUri = (v.subject as { uri?: unknown }).uri;
  if (typeof subjectUri !== 'string' || !parseAtUri(subjectUri)) return null;

  return {
    // Narrowed, not dropped. A reaction with an emoji this build does not know
    // is still a reaction the user made, and hiding it would let the UI offer
    // to react a second time to a flush they already reacted to — a duplicate
    // record is worse than an approximate emoji. (The public read route in
    // §4 drops them instead, because there the emoji is the whole payload.)
    emoji: toReactionEmoji(v.emoji),
    subjectUri,
    // Same reasoning for a missing timestamp: it is only used for ordering.
    createdAt: typeof v.createdAt === 'string' ? v.createdAt : '',
  };
}

/** listRecords pages at 100; ten of them is 1,000 reactions, which is plenty
 *  to answer "have I reacted to anything on this screen" and bounds the work
 *  for the handful of accounts that will react to everything. */
const REACTION_PAGE_LIMIT = 100;
const REACTION_MAX_PAGES = 10;

/**
 * List the signed-in user's own reactions, so the UI knows what it already
 * reacted to without waiting for Constellation to index.
 *
 * This is why the reaction bar does not flicker. Constellation lags the
 * firehose by seconds, so immediately after reacting the backlink index still
 * reports nothing; asking the user's own PDS is authoritative and immediate.
 *
 * The Agent built from an `OAuthSession` already points at that user's PDS —
 * the session carries the resolved service endpoint from sign-in — so there is
 * no host to pass in and, importantly, no caller-supplied endpoint anywhere in
 * this path.
 *
 * `authorHandle` is left null: every record here belongs to the signed-in user,
 * who already knows who they are, and resolving it would cost a round trip to
 * fill in a field nothing renders.
 */
export async function listMyReactions(
  session: OAuthSession,
): Promise<HydratedReaction[]> {
  if (typeof window === 'undefined') {
    throw new Error('API client can only be used on the client side');
  }

  const agent = new Agent(session);
  const reactions: HydratedReaction[] = [];
  let cursor: string | undefined;

  for (let page = 0; page < REACTION_MAX_PAGES; page += 1) {
    try {
      const { data } = await agent.com.atproto.repo.listRecords({
        repo: session.sub,
        collection: REACTION_NSID,
        limit: REACTION_PAGE_LIMIT,
        cursor,
      });

      for (const record of data.records) {
        const parsed = readReactionValue(record.value);
        if (!parsed) continue;
        reactions.push({
          uri: record.uri,
          authorDid: session.sub,
          authorHandle: null,
          emoji: parsed.emoji,
          subjectUri: parsed.subjectUri,
          createdAt: parsed.createdAt,
        });
      }

      // Stop on no cursor, and also on a cursor that did not move: a PDS that
      // echoes the same cursor forever would otherwise spin this loop against
      // the page cap while re-adding the same records.
      if (!data.cursor || data.cursor === cursor) break;
      cursor = data.cursor;
    } catch (error) {
      console.error('Failed to list reactions:', error);
      // A later page failing should not discard the pages that succeeded: a
      // partial answer still stops the UI from offering duplicate reactions on
      // most of the screen. Only a first-page failure is worth reporting.
      if (reactions.length > 0) return reactions;
      rethrowWrite(error);
    }
  }

  return reactions;
}
