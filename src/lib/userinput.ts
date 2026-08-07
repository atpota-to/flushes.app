/**
 * The `app.userinput.*` lexicon, in TypeScript.
 *
 * Flushes does not own this namespace and does not publish these schemas.
 * They belong to [userinput.app](https://userinput.app), whose repo
 * (`did:plc:uyixj57k6nmxrdj7pjs2ss5s`) carries them as
 * `com.atproto.lexicon.schema` records and whose domain answers the
 * `_lexicon.userinput.app` TXT lookup that makes the NSIDs resolvable. This
 * module is a *reader* of somebody else's schema, which is the point: the
 * feedback board is not a Flushes feature that happens to use atproto, it is a
 * Flushes surface onto a shared collection. The same discussion is visible on
 * userinput.app, and a vote cast there counts here.
 *
 * That is also why nothing here invents a field. Every cap and every enum below
 * is copied from the published schema, and where this file is stricter than the
 * lexicon it says so and says why. Inventing a tighter limit would mean a
 * perfectly valid record written by another client renders here but cannot be
 * written here, which is the sort of asymmetry that makes a shared lexicon
 * stop being shared.
 *
 * Two halves:
 *
 *   1. The vocabulary — NSIDs, the status enum, the caps. Facts about the
 *      schema.
 *   2. The parsers. Everything that reaches them came out of a stranger's repo
 *      through Slingshot, so every field arrives as `unknown` and is checked
 *      rather than asserted. A record that does not fit is dropped, never
 *      coerced: a feedback item with no title is not a feedback item.
 *
 * No React, no DOM, no atproto SDK. The API routes, the write path and the
 * pages all read it.
 */

import { countGraphemes } from './reply-limits';

/* -------------------------------------------------------------------------
 * The collections
 * ---------------------------------------------------------------------- */

/** A feedback board. Lives in the owner's repo; the repo *is* the owner. */
export const SPACE_NSID = 'app.userinput.space';

/** One piece of feedback, in its author's repo, pointing at a space. */
export const DISCUSSION_NSID = 'app.userinput.discussion';

/**
 * A reply on a discussion.
 *
 * Named with the `FEEDBACK_` prefix only to keep it apart from
 * `REPLY_NSID` in `lib/oauth/scopes.ts`, which is `im.flushing.reply` — a
 * different collection about a different thing. Nothing else in this file
 * carries a prefix, because nothing else collides.
 */
export const FEEDBACK_REPLY_NSID = 'app.userinput.reply';

/** A vote in favour, in the voter's repo. See `VOTE_RKEY_RULE`. */
export const UPVOTE_NSID = 'app.userinput.upvote';

/** A vote against, on the same terms. */
export const DOWNVOTE_NSID = 'app.userinput.downvote';

/** An official state assigned to a discussion by the space's owner. */
export const STATUS_NSID = 'app.userinput.status';

/** A discussion or reply hidden by the space's owner. */
export const HIDE_NSID = 'app.userinput.hide';

/** A discussion held at the top of a space by the space's owner. */
export const PIN_NSID = 'app.userinput.pin';

/**
 * The rule that makes a vote idempotent, written down because it is the one
 * thing about this lexicon that is not obvious from the field list.
 *
 * A vote record's *record key is its subject's record key*. Not a TID, not a
 * hash — the same rkey the discussion or reply has in its own author's repo. So
 * `putRecord` at that key is the whole of casting a vote: a second press writes
 * the same record again rather than adding a duplicate, and there is no
 * "have I already voted" round trip in the write path at all.
 *
 * Two consequences the UI has to hold:
 *
 *   - Upvote and downvote are different *collections*, so the rkey rule does
 *     not stop somebody holding both at once. Switching sides means writing one
 *     and deleting the other, in that order; see `castVote` in
 *     `lib/feedback-client.ts`.
 *   - rkeys are unique per repo and per collection, not globally. Two
 *     discussions by different authors could in principle share an rkey, and
 *     one voter's two votes would then collide. In practice both are TIDs,
 *     which encode a microsecond timestamp and a random clock id, so this is a
 *     collision between two records created in the same microsecond by two
 *     clients that also drew the same clock id. The lexicon accepts that trade
 *     and so does this app.
 */
export const VOTE_RKEY_RULE =
  "a vote's record key is its subject's record key, so a repeat press overwrites";

/* -------------------------------------------------------------------------
 * The caps, copied from the schema
 * ---------------------------------------------------------------------- */

/**
 * Lexicon `maxGraphemes` and `maxLength` for every field this app writes.
 *
 * `maxLength` in a lexicon counts UTF-8 *bytes*, not characters, which is why
 * both numbers are here and both are checked: 300 graphemes of emoji is well
 * past 600 bytes, so a title can satisfy the grapheme cap and still be refused
 * by a PDS that validates the record. Checking both means the composer says so
 * before the write rather than after it — the same reasoning
 * `lib/reply-limits.ts` gives for the flush reply composer.
 */
export const LIMITS = {
  discussionTitle: { graphemes: 300, bytes: 600 },
  discussionBody: { graphemes: 10_000, bytes: 20_000 },
  replyBody: { graphemes: 10_000, bytes: 20_000 },
  spaceName: { graphemes: 100, bytes: 200 },
  spaceDescription: { graphemes: 1500, bytes: 3000 },
  statusNote: { graphemes: 1500, bytes: 3000 },
  /** `tags.maxLength` on a discussion: eight tag *values*, 64 bytes each. */
  discussionTags: 8,
  tagValue: 64,
  /** `tags.maxLength` on a space: the whole vocabulary a board offers. */
  spaceTags: 24,
} as const;

/** Does `text` fit both halves of a cap? */
export function withinLimit(
  text: string,
  limit: { graphemes: number; bytes: number },
): boolean {
  if (countGraphemes(text) > limit.graphemes) return false;
  return new TextEncoder().encode(text).length <= limit.bytes;
}

/* -------------------------------------------------------------------------
 * Status
 * ---------------------------------------------------------------------- */

/** The `state` enum, in the order the lexicon lists it. */
export const STATUS_STATES = [
  'open',
  'under-review',
  'backlog',
  'planned',
  'in-progress',
  'implemented',
  'declined',
  'duplicate',
  'closed',
] as const;

export type StatusState = (typeof STATUS_STATES)[number];

/**
 * How each state is written and coloured on this site.
 *
 * `tone` names one of four groups rather than a colour, so the stylesheet
 * decides what they look like and this file stays free of hex. The grouping is
 * the useful part: `open` is the absence of a decision and is drawn as nothing
 * at all, `live` states are ones somebody is going to act on, `done` is
 * shipped, and `shut` covers the three ways a request ends without being built.
 *
 * The labels are sentence case and say what happened rather than naming a
 * workflow stage — "Not doing this" instead of "Declined", because a person who
 * filed a suggestion is reading it and a status chip is the whole of the reply
 * they get.
 */
export const STATUS_META: Record<
  StatusState,
  { label: string; tone: 'open' | 'live' | 'done' | 'shut' }
> = {
  open: { label: 'Open', tone: 'open' },
  'under-review': { label: 'Looking at it', tone: 'live' },
  backlog: { label: 'On the list', tone: 'live' },
  planned: { label: 'Planned', tone: 'live' },
  'in-progress': { label: 'Being built', tone: 'live' },
  implemented: { label: 'Shipped', tone: 'done' },
  declined: { label: 'Not doing this', tone: 'shut' },
  duplicate: { label: 'Already filed', tone: 'shut' },
  closed: { label: 'Closed', tone: 'shut' },
};

/** Is `value` one of the nine states? */
export function isStatusState(value: unknown): value is StatusState {
  return typeof value === 'string' && (STATUS_STATES as readonly string[]).includes(value);
}

/* -------------------------------------------------------------------------
 * Shapes
 * ---------------------------------------------------------------------- */

/** `com.atproto.repo.strongRef`: which record, and which version of it. */
export interface Ref {
  uri: string;
  cid: string;
}

/** A tag as a space declares it: a stable value, and what to call it. */
export interface SpaceTag {
  value: string;
  label: string;
}

/** An `app.userinput.space`, as this app reads one. */
export interface Space {
  uri: string;
  cid: string;
  /** The repo it lives in, which is the account that owns the board. */
  ownerDid: string;
  name: string;
  description: string | null;
  tags: SpaceTag[];
  createdAt: string;
}

/** An `app.userinput.discussion`, hydrated but not yet counted. */
export interface Discussion {
  uri: string;
  cid: string;
  authorDid: string;
  spaceUri: string;
  title: string;
  body: string | null;
  tags: string[];
  createdAt: string;
  /** How many images the record carries. The blobs themselves are not read. */
  imageCount: number;
}

/** An `app.userinput.reply`. */
export interface FeedbackReply {
  uri: string;
  cid: string;
  authorDid: string;
  subjectUri: string;
  /** The reply being answered, or null for one answering the discussion. */
  parentUri: string | null;
  body: string;
  createdAt: string;
}

/** An `app.userinput.status`, once we know who wrote it. */
export interface Status {
  uri: string;
  subjectUri: string;
  state: StatusState;
  note: string | null;
  duplicateOfUri: string | null;
  createdAt: string;
}

/* -------------------------------------------------------------------------
 * Parsing
 *
 * Everything below takes `unknown` and returns a value or null. The input is a
 * record body out of a stranger's repository: nothing enforces a lexicon on the
 * way out of a PDS, so the schema above describes what a *well-behaved* client
 * writes and not what will arrive.
 * ---------------------------------------------------------------------- */

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/** Parse an at:// URI into its parts, or null if it isn't one. */
export function parseUri(
  uri: unknown,
): { repo: string; collection: string; rkey: string } | null {
  if (typeof uri !== 'string' || !uri.startsWith('at://')) return null;
  const parts = uri.slice('at://'.length).split('/');
  if (parts.length !== 3 || parts.some((part) => !part)) return null;
  return { repo: parts[0], collection: parts[1], rkey: parts[2] };
}

/** Build the at:// URI a record has, given where it lives. */
export function toUri(repo: string, collection: string, rkey: string): string {
  return `at://${repo}/${collection}/${rkey}`;
}

/**
 * Read a `strongRef`, requiring `collection` if one is named.
 *
 * The collection check is what stops a discussion pointing its `space` at
 * another discussion, or a vote naming a space as its subject. Both are
 * writable by hand and both would otherwise be counted somewhere they do not
 * belong — the vote against a whole board, filed as a vote on nothing.
 */
export function parseRef(value: unknown, collection?: string): Ref | null {
  if (!isObject(value)) return null;
  const parsed = parseUri(value.uri);
  if (!parsed) return null;
  if (collection && parsed.collection !== collection) return null;
  if (typeof value.cid !== 'string' || !value.cid) return null;
  return { uri: value.uri as string, cid: value.cid };
}

/**
 * A string field, trimmed, or null when it is absent or empty.
 *
 * Over-long values are truncated rather than rejected. A lexicon cap is a
 * promise its author's client makes, and a record that broke it is still a
 * record somebody wrote — dropping a 30,000-character bug report loses the
 * report, where cutting it loses the tail. Titles are the exception and are
 * dropped by their caller, because a truncated title is a different sentence.
 */
function readText(value: unknown, maxBytes: number): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  // Sliced by characters against a byte budget, which over-cuts for non-ASCII
  // and never under-cuts. That is the safe direction: this bound exists to stop
  // an unbounded string reaching the content filter and the page, not to land
  // exactly on the lexicon's number.
  return trimmed.length > maxBytes ? trimmed.slice(0, maxBytes) : trimmed;
}

/** The tag values on a discussion: strings, deduplicated, capped. */
function readTagValues(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const tags: string[] = [];
  for (const entry of value) {
    if (typeof entry !== 'string') continue;
    const tag = entry.trim().slice(0, LIMITS.tagValue);
    if (!tag || tags.includes(tag)) continue;
    tags.push(tag);
    if (tags.length >= LIMITS.discussionTags) break;
  }
  return tags;
}

/**
 * Read an `app.userinput.space`.
 *
 * `ownerDid` is taken from the URI rather than from anything inside the record,
 * because the repo a record sits in is the one claim about it that a PDS
 * enforces. A `did` field in the body would be a self-assertion.
 */
export function parseSpace(uri: string, cid: string, value: unknown): Space | null {
  const parsed = parseUri(uri);
  if (!parsed || parsed.collection !== SPACE_NSID) return null;
  if (!isObject(value)) return null;

  const name = readText(value.name, LIMITS.spaceName.bytes);
  if (!name) return null;

  const tags: SpaceTag[] = [];
  if (Array.isArray(value.tags)) {
    for (const entry of value.tags) {
      if (!isObject(entry)) continue;
      const tagValue = readText(entry.value, LIMITS.tagValue);
      if (!tagValue || tags.some((tag) => tag.value === tagValue)) continue;
      // A tag with no label is labelled by its own value. The lexicon requires
      // both, but a missing label costs a caption and not the tag itself.
      tags.push({ value: tagValue, label: readText(entry.label, LIMITS.tagValue) ?? tagValue });
      if (tags.length >= LIMITS.spaceTags) break;
    }
  }

  return {
    uri,
    cid,
    ownerDid: parsed.repo,
    name,
    description: readText(value.description, LIMITS.spaceDescription.bytes),
    tags,
    createdAt: typeof value.createdAt === 'string' ? value.createdAt : '',
  };
}

/**
 * Read an `app.userinput.discussion`.
 *
 * A missing or unusable `space` ref is fatal here rather than defaulted,
 * because a discussion's whole identity is the board it was filed on. Callers
 * still check the space matches the one they asked about — Constellation
 * answers with records that link to a target, and "links to" is a weaker claim
 * than "belongs to" for anything a stranger can write.
 */
export function parseDiscussion(uri: string, cid: string, value: unknown): Discussion | null {
  const parsed = parseUri(uri);
  if (!parsed || parsed.collection !== DISCUSSION_NSID) return null;
  if (!isObject(value)) return null;

  const space = parseRef(value.space, SPACE_NSID);
  if (!space) return null;

  // Dropped rather than truncated: see `readText`. A title is the sentence the
  // board is a list of, and half of one is a different sentence.
  const title = readText(value.title, LIMITS.discussionTitle.bytes);
  if (!title) return null;

  return {
    uri,
    cid,
    authorDid: parsed.repo,
    spaceUri: space.uri,
    title,
    body: readText(value.body, LIMITS.discussionBody.bytes),
    tags: readTagValues(value.tags),
    createdAt: typeof value.createdAt === 'string' ? value.createdAt : '',
    imageCount: Array.isArray(value.images) ? value.images.length : 0,
  };
}

/** Read an `app.userinput.reply`. */
export function parseFeedbackReply(
  uri: string,
  cid: string,
  value: unknown,
): FeedbackReply | null {
  const parsed = parseUri(uri);
  if (!parsed || parsed.collection !== FEEDBACK_REPLY_NSID) return null;
  if (!isObject(value)) return null;

  const subject = parseRef(value.subject, DISCUSSION_NSID);
  if (!subject) return null;

  const body = readText(value.body, LIMITS.replyBody.bytes);
  if (!body) return null;

  // The parent is optional and, when present, must be another reply. A parent
  // naming the discussion is the same thing as no parent and is normalised to
  // null here, so the thread builder has one spelling of "top level".
  const parent = parseRef(value.parent, FEEDBACK_REPLY_NSID);

  return {
    uri,
    cid,
    authorDid: parsed.repo,
    subjectUri: subject.uri,
    parentUri: parent && parent.uri !== uri ? parent.uri : null,
    body,
    createdAt: typeof value.createdAt === 'string' ? value.createdAt : '',
  };
}

/**
 * Read an `app.userinput.status`.
 *
 * Nothing here checks who wrote it — that is the caller's job and it is the
 * whole of what makes a status official. Anyone can write a record saying their
 * own suggestion is `implemented`; it is only a status because the space's
 * owner wrote it, and only the caller knows who the owner is.
 */
export function parseStatus(uri: string, value: unknown): Status | null {
  const parsed = parseUri(uri);
  if (!parsed || parsed.collection !== STATUS_NSID) return null;
  if (!isObject(value)) return null;

  const subject = parseRef(value.subject, DISCUSSION_NSID);
  if (!subject) return null;
  if (!isStatusState(value.state)) return null;

  const duplicateOf = parseRef(value.duplicateOf, DISCUSSION_NSID);

  return {
    uri,
    subjectUri: subject.uri,
    state: value.state,
    note: readText(value.note, LIMITS.statusNote.bytes),
    // Only meaningful on a `duplicate`, and dropped otherwise so no surface has
    // to decide what a pointer to a canonical discussion means on a `planned`.
    duplicateOfUri: value.state === 'duplicate' && duplicateOf ? duplicateOf.uri : null,
    createdAt: typeof value.createdAt === 'string' ? value.createdAt : '',
  };
}

/**
 * Read the `subject` out of a moderation record — `hide`, `pin`, `lock` — and
 * the space it claims to apply to.
 *
 * One parser for three collections because they have the same two fields and
 * the caller already knows which collection it asked Constellation for. `space`
 * is checked against the board being rendered by the caller: a hide record
 * naming a different space is somebody else's moderation.
 */
export function parseModeration(
  value: unknown,
): { subjectUri: string; spaceUri: string } | null {
  if (!isObject(value)) return null;
  const subject = parseRef(value.subject);
  const space = parseRef(value.space, SPACE_NSID);
  if (!subject || !space) return null;
  return { subjectUri: subject.uri, spaceUri: space.uri };
}

/* -------------------------------------------------------------------------
 * Reducing
 * ---------------------------------------------------------------------- */

/**
 * The status that applies, out of every status written about one discussion.
 *
 * "Latest createdAt wins", per the lexicon. `createdAt` is a claim the writer
 * makes about itself and a moderator could backdate one, deliberately or by
 * having a wrong clock — which is survivable here in a way it would not be in a
 * feed, because the set being compared is one board owner's statuses on one
 * discussion, and the worst case is that their own older decision stands.
 *
 * The record key breaks a tie. Statuses are TID-keyed and TIDs are ordered, so
 * two statuses stamped in the same millisecond still resolve the same way on
 * every request rather than depending on which order Constellation answered in.
 */
export function latestStatus(statuses: readonly Status[]): Status | null {
  let latest: Status | null = null;
  let latestTime = Number.NEGATIVE_INFINITY;

  for (const status of statuses) {
    const time = Date.parse(status.createdAt);
    const at = Number.isNaN(time) ? 0 : time;
    if (latest === null || at > latestTime || (at === latestTime && status.uri > latest.uri)) {
      latest = status;
      latestTime = at;
    }
  }

  return latest;
}
