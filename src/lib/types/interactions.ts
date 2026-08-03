/**
 * The one place reactions and replies are described.
 *
 * These two collections are not in Supabase — the firehose consumer that fills
 * `flushing_records` lives outside this repo and only indexes
 * `im.flushing.right.now`. Reactions and replies are therefore assembled at
 * read time from Constellation (which knows *which* records point at a flush)
 * plus a `getRecord` against each author's own PDS (which knows what those
 * records say). The `Record` / `Hydrated` split below is that seam: the
 * `*Record` types are exactly what gets written to and read back from a repo,
 * the `Hydrated*` types are the assembled view the API hands to the UI.
 *
 * Same reasoning as `flush.ts`: one declaration per shape, so a field cannot
 * drift between the writer and the reader.
 */

/** com.atproto.repo.strongRef */
export interface StrongRef {
  uri: string;
  cid: string;
}

/** The on-wire im.flushing.reaction record. */
export interface ReactionRecord {
  $type: 'im.flushing.reaction';
  subject: StrongRef;
  emoji: string;
  createdAt: string;
}

/** The on-wire im.flushing.reply record. */
export interface ReplyRecord {
  $type: 'im.flushing.reply';
  text: string;
  emoji?: string;
  reply: { root: StrongRef; parent: StrongRef };
  createdAt: string;
}

/** Counts for one flush, as served by /api/flush/interactions. */
export interface InteractionCounts {
  /** Total reaction records pointing at this flush. */
  reactions: number;
  /** Distinct DIDs that reacted. */
  reactors: number;
  /** Direct replies whose parent is this flush. */
  replies: number;
  /** Per-emoji reaction tally, descending by count. May be empty when only
   *  aggregate counts were requested. */
  byEmoji: { emoji: string; count: number }[];
}

/** A reaction hydrated from its author's PDS. */
export interface HydratedReaction {
  uri: string;
  authorDid: string;
  authorHandle: string | null;
  emoji: string;
  subjectUri: string;
  createdAt: string;
}

/** A reply hydrated from its author's PDS. */
export interface HydratedReply {
  uri: string;
  cid: string;
  authorDid: string;
  authorHandle: string | null;
  text: string;
  emoji?: string;
  rootUri: string;
  parentUri: string;
  createdAt: string;
  /** Depth in the thread; 0 for a direct reply to the flush. */
  depth: number;
}
