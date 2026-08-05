import { OAuthSession } from '@atproto/oauth-client-browser';
import { Agent } from '@atproto/api';
import { toFlushEmoji } from './flush-emoji';
import { toReactionEmoji } from './reaction-emoji';
import { SCOPE_UPGRADE_REQUIRED } from './scope-error';
import { MAX_REPLY_BYTES, MAX_REPLY_GRAPHEMES, countGraphemes } from './reply-limits';
import { parseAtUri } from './types/flush';
import type {
  HydratedReaction,
  ReactionRecord,
  ReplyRecord,
  StrongRef,
} from './types/interactions';
import {
  ENTRANCE_NOTE_NSID,
  ENTRANCE_NSID,
  FLUSHING_NSID,
  FUNDRAISER_NSID,
  PREFERENCES_NSID,
  REACTION_NSID,
  REPLY_NSID,
} from './oauth/scopes';
import {
  parseEntranceConfig,
  parseUpdateNote,
  type EntranceConfig,
  type UpdateNote,
  type UpdateNoteItem,
} from './entrance';
import {
  PREFERENCES_RKEY,
  parsePreferences,
  preferencesToRecord,
  type Preferences,
} from './preferences';
import {
  ADMIN_DID,
  FUNDRAISER_RKEY,
  FUNDRAISER_SOURCE,
  parseFundraiserRecord,
  type FundraiserRecord,
} from './fundraiser';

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
 * Re-exported, not defined here.
 *
 * `SCOPE_UPGRADE_REQUIRED`, `MAX_REPLY_GRAPHEMES` and `countGraphemes` are all
 * things a *component* needs — the reaction bar matches the first against its
 * `error` prop, the reply composer renders the other two as a live counter —
 * and none of them needs an atproto agent. But this module imports
 * `@atproto/oauth-client-browser` and `@atproto/api` at the top, so importing
 * any of them from here dragged ~130 kB of SDK into the initial bundle of every
 * route rendering those components, defeating the `await import()` calls the
 * pages use for exactly this reason. They now live in dependency-free leaf
 * modules and are re-exported here so §3 still has one source of truth and any
 * existing `from '@/lib/api-client'` import keeps working. New component code
 * should import from the leaf module directly.
 */
export { SCOPE_UPGRADE_REQUIRED } from './scope-error';
export { MAX_REPLY_GRAPHEMES, countGraphemes } from './reply-limits';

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

/* -------------------------------------------------------------------------
 * Preferences
 *
 * One record, rkey `self`, in the signed-in user's own repo — the same
 * singleton shape the fundraiser total uses, and for the same reason: there is
 * one current answer, so a `putRecord` that replaces it beats a `createRecord`
 * that leaves a trail of superseded settings nothing knows how to order.
 *
 * This is the sync in "sync across devices". The browser's own copy is what
 * the app actually reads on every render; these two functions are how that copy
 * gets to a second device and back.
 * ---------------------------------------------------------------------- */

/**
 * Read the settings stored in the user's repo, or null if there are none.
 *
 * Null is not an error and is the normal state for everybody until the first
 * time they change a setting. It is also what a session predating
 * `repo:im.flushing.preferences` gets — a read it is not scoped for — and that
 * is deliberately not raised as a scope upgrade here: this runs on every page
 * load behind the provider, and a failed *read* costs nothing but the sync,
 * whereas surfacing it would put a "sign out and back in" prompt in front of
 * somebody who had not asked for anything. The write path is where that
 * conversation belongs, because that is where the user is standing in front of
 * a switch they just flicked.
 */
export async function readPreferences(
  session: OAuthSession,
): Promise<Preferences | null> {
  if (typeof window === 'undefined') {
    throw new Error('API client can only be used on the client side');
  }

  try {
    const { data } = await new Agent(session).com.atproto.repo.getRecord({
      repo: session.sub,
      collection: PREFERENCES_NSID,
      rkey: PREFERENCES_RKEY,
    });
    return parsePreferences(data.value);
  } catch (error) {
    // getRecord throws RecordNotFound rather than answering empty, so "this
    // account has never saved settings" arrives here as an exception and is
    // the ordinary first-run path rather than something to report.
    console.info('No stored preferences for this account yet:', error);
    return null;
  }
}

/**
 * Publish the settings, stamped with the moment they were published.
 *
 * The returned `updatedAt` is what the caller must adopt: it is the value now
 * written in the repo, and it is what every other device will compare against.
 * A caller that kept its own timestamp instead would hold a record claiming a
 * different age from the one that exists, and the next device to sync would
 * resolve the conflict against a number nobody wrote.
 *
 * Stamped here rather than taken from the caller for the same reason the
 * fundraiser's is: it means "when this was published", and the only honest
 * answer to that is now.
 */
export async function writePreferences(
  session: OAuthSession,
  prefs: Preferences,
): Promise<string> {
  if (typeof window === 'undefined') {
    throw new Error('API client can only be used on the client side');
  }

  const updatedAt = new Date().toISOString();

  try {
    await new Agent(session).com.atproto.repo.putRecord({
      repo: session.sub,
      collection: PREFERENCES_NSID,
      rkey: PREFERENCES_RKEY,
      record: { $type: PREFERENCES_NSID, ...preferencesToRecord(prefs, updatedAt) },
    });
  } catch (error) {
    console.error('Failed to write preferences:', error);
    // Every session issued before this collection joined SCOPE lands here, so
    // this is the expected path for existing users rather than an edge case.
    // rethrowWrite turns it into SCOPE_UPGRADE_REQUIRED, which /settings
    // explains in place — the settings themselves have already been applied
    // and stored locally by the time this runs.
    rethrowWrite(error);
  }

  return updatedAt;
}

/* -------------------------------------------------------------------------
 * The fundraiser total
 *
 * One record, one repo, one writer. Everything else in this file is a thing
 * every signed-in user does; these two are what the account that runs the site
 * does when it has a new figure to publish, and what /admin uses to prefill
 * the form before it does.
 * ---------------------------------------------------------------------- */

/**
 * Read the total straight from the writer's own repo.
 *
 * Not through /api/fundraiser/total, which is what everybody else reads and is
 * cached for five minutes at the CDN. The one person who must never be shown a
 * five-minute-old figure is the person about to overwrite it — prefilling the
 * form with a stale number is how a correction gets silently undone.
 *
 * A missing record is not an error. It is the state this app is in until the
 * first total is published, and it means the form opens empty.
 */
export async function readFundraiserTotal(
  session: OAuthSession,
): Promise<FundraiserRecord | null> {
  if (typeof window === 'undefined') {
    throw new Error('API client can only be used on the client side');
  }

  const agent = new Agent(session);

  try {
    const { data } = await agent.com.atproto.repo.getRecord({
      repo: session.sub,
      collection: FUNDRAISER_NSID,
      rkey: FUNDRAISER_RKEY,
    });
    return parseFundraiserRecord(data.value);
  } catch (error) {
    // getRecord throws RecordNotFound rather than returning an empty result,
    // so "there is no record yet" arrives here as an exception and is the
    // normal first-run path. Anything else is worth seeing in the console, but
    // still resolves to null: the form can open empty either way, and refusing
    // to render it would leave no way to publish the first total.
    console.error('Failed to read the fundraiser record:', error);
    return null;
  }
}

/**
 * Publish new figures.
 *
 * `putRecord` at the fixed rkey, so this replaces the total rather than
 * appending another one — see FUNDRAISER_RKEY for why there is exactly one
 * record. `updatedAt` is stamped here rather than taken from the caller: it
 * means "when this was published", and the one honest answer to that is now.
 *
 * The DID check is not the security boundary — a PDS will not let anybody write
 * to a repo that is not theirs, so the boundary is already there and is not
 * ours. It is here so that a UI bug which rendered /admin to the wrong account
 * fails loudly instead of quietly writing a fundraiser record into a stranger's
 * repo, where it would sit forever, be visible to anyone reading their records,
 * and mean nothing.
 */
export async function writeFundraiserTotal(
  session: OAuthSession,
  figures: { raisedUsd: number; goalUsd: number },
): Promise<FundraiserRecord> {
  if (typeof window === 'undefined') {
    throw new Error('API client can only be used on the client side');
  }
  if (session.sub !== ADMIN_DID) {
    throw new Error('Only the Flushes account can publish the fundraiser total.');
  }

  const raisedUsd = Math.max(0, Math.floor(figures.raisedUsd));
  const goalUsd = Math.max(1, Math.floor(figures.goalUsd));
  if (!Number.isFinite(raisedUsd) || !Number.isFinite(goalUsd)) {
    throw new Error('Both figures have to be whole numbers of dollars.');
  }

  const record = {
    $type: FUNDRAISER_NSID,
    raisedUsd,
    goalUsd,
    updatedAt: new Date().toISOString(),
    source: FUNDRAISER_SOURCE,
  };

  try {
    await new Agent(session).com.atproto.repo.putRecord({
      repo: session.sub,
      collection: FUNDRAISER_NSID,
      rkey: FUNDRAISER_RKEY,
      record,
    });
  } catch (error) {
    // A session issued before repo:im.flushing.fundraiser was added to SCOPE
    // cannot write this collection, and that is the expected state for the one
    // account that does — it was signed in long before the collection existed.
    // rethrowWrite turns the refusal into the message the UI explains.
    rethrowWrite(error);
  }

  return { raisedUsd, goalUsd, updatedAt: record.updatedAt };
}

/* -------------------------------------------------------------------------
 * The front door
 *
 * Same shape as the fundraiser above and for the same reason: the write goes
 * to the SIGNER's repo, and every read in the app looks only in ADMIN_DID's.
 * Somebody who got past the UI gate on /admin would publish a door into their
 * own repo, where nothing would ever read it.
 * ---------------------------------------------------------------------- */

/** There is one of these and it always has this key. */
export const ENTRANCE_RKEY = 'self';

function browserOnly(): void {
  if (typeof window === 'undefined') {
    throw new Error('API client can only be used on the client side');
  }
}

/**
 * The published settings, read straight from the repo.
 *
 * Not from /api/entrance, which is cached for a minute: the one person who
 * must not be shown a stale door is the one about to change it.
 */
export async function readEntranceConfig(
  session: OAuthSession,
): Promise<EntranceConfig | null> {
  browserOnly();
  try {
    const { data } = await new Agent(session).com.atproto.repo.getRecord({
      repo: session.sub,
      collection: ENTRANCE_NSID,
      rkey: ENTRANCE_RKEY,
    });
    return parseEntranceConfig(data.value);
  } catch (error) {
    // getRecord throws RecordNotFound rather than returning empty, so "nothing
    // published yet" arrives here as an exception and is the normal first run.
    console.error('Failed to read the entrance record:', error);
    return null;
  }
}

/** Publish the settings. putRecord at the fixed rkey: this replaces, not appends. */
export async function writeEntranceConfig(
  session: OAuthSession,
  config: Omit<EntranceConfig, 'updatedAt'>,
): Promise<EntranceConfig> {
  browserOnly();

  const record: Record<string, unknown> = {
    $type: ENTRANCE_NSID,
    door: config.door,
    closed: config.closed,
    closedTitle: config.closedTitle,
    closedNote: config.closedNote,
    updatedAt: new Date().toISOString(),
  };
  // Absent rather than null: the lexicon says optional, and a null would be a
  // claim that there is a note whose URI is nothing.
  if (config.noteUri) record.noteUri = config.noteUri;

  try {
    await new Agent(session).com.atproto.repo.putRecord({
      repo: session.sub,
      collection: ENTRANCE_NSID,
      rkey: ENTRANCE_RKEY,
      record,
    });
  } catch (error) {
    rethrowWrite(error);
  }

  return { ...config, updatedAt: record.updatedAt as string };
}

/** Every note in the repo, newest first. */
export async function listUpdateNotes(
  session: OAuthSession,
): Promise<UpdateNote[]> {
  browserOnly();
  try {
    const { data } = await new Agent(session).com.atproto.repo.listRecords({
      repo: session.sub,
      collection: ENTRANCE_NOTE_NSID,
      limit: 50,
      reverse: true,
    });
    const notes: UpdateNote[] = [];
    for (const entry of data.records) {
      const note = parseUpdateNote(entry.uri, entry.value);
      if (note) notes.push(note);
    }
    return notes;
  } catch (error) {
    console.error('Failed to list update notes:', error);
    return [];
  }
}

export interface UpdateNoteDraft {
  version: string;
  title: string;
  items: UpdateNoteItem[];
}

function noteRecord(draft: UpdateNoteDraft, createdAt: string) {
  return {
    $type: ENTRANCE_NOTE_NSID,
    version: draft.version,
    title: draft.title,
    // Empty rows are how a half-filled form looks, not how a note looks.
    items: draft.items
      .filter((item) => item.lead.trim() || item.body.trim())
      .map((item) => ({ lead: item.lead.trim(), body: item.body.trim() })),
    createdAt,
  };
}

/**
 * Write a note.
 *
 * `uri` absent creates one at a fresh TID; present replaces that one in place,
 * which is what keeps a note that is already live from changing its URI out
 * from under the config record pointing at it.
 */
export async function writeUpdateNote(
  session: OAuthSession,
  draft: UpdateNoteDraft,
  uri?: string,
): Promise<UpdateNote> {
  browserOnly();

  const createdAt = new Date().toISOString();
  const record = noteRecord(draft, createdAt);
  let resultUri = uri ?? '';

  try {
    const agent = new Agent(session);
    if (uri) {
      const { rkey } = repoTarget(uri);
      await agent.com.atproto.repo.putRecord({
        repo: session.sub,
        collection: ENTRANCE_NOTE_NSID,
        rkey,
        record,
      });
    } else {
      const { data } = await agent.com.atproto.repo.createRecord({
        repo: session.sub,
        collection: ENTRANCE_NOTE_NSID,
        record,
      });
      resultUri = data.uri;
    }
  } catch (error) {
    rethrowWrite(error);
  }

  const parsed = parseUpdateNote(resultUri, record);
  if (!parsed) throw new Error('A note needs a title and at least one line.');
  return parsed;
}

export async function deleteUpdateNote(
  session: OAuthSession,
  uri: string,
): Promise<void> {
  browserOnly();
  try {
    const { rkey } = repoTarget(uri);
    await new Agent(session).com.atproto.repo.deleteRecord({
      repo: session.sub,
      collection: ENTRANCE_NOTE_NSID,
      rkey,
    });
  } catch (error) {
    rethrowWrite(error);
  }
}
