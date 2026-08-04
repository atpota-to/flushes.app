/**
 * The one place reactions and replies are described.
 *
 * The `Record` / `Hydrated` split below is a seam: the `*Record` types are
 * exactly what gets written to and read back from a repo, the `Hydrated*`
 * types are the view the API hands to the UI.
 *
 * The name is a leftover worth explaining. These two collections used to be
 * assembled at read time from Constellation plus a `getRecord` against each
 * author's PDS — genuinely *hydrated*, one round trip per author — because the
 * firehose consumer carried only `im.flushing.right.now`. It now indexes both,
 * into `flushing_replies` and `flushing_reactions`, so they are read from our
 * own app view in one query (`src/lib/flush-index.ts`). The seam is still the
 * right shape; only the thing on the far side of it changed.
 *
 * One consequence shows in `createdAt` below.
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

/** A reaction as the API serves it, read from our index. */
export interface HydratedReaction {
  uri: string;
  authorDid: string;
  authorHandle: string | null;
  emoji: string;
  subjectUri: string;
  /**
   * When the record entered the network, **not** the `createdAt` it declares.
   * Backdating is not honoured for interactions: a reaction is a response to
   * something, and there is no reading in which it happened first. The claimed
   * value is still stored in the index; it is simply not what we report.
   */
  createdAt: string;
}

/** A reply as the API serves it, read from our index. */
export interface HydratedReply {
  uri: string;
  cid: string;
  authorDid: string;
  authorHandle: string | null;
  text: string;
  emoji?: string;
  rootUri: string;
  parentUri: string;
  /** As `HydratedReaction.createdAt` — the commit time, not the claimed one. */
  createdAt: string;
  /** Depth in the thread; 0 for a direct reply to the flush. */
  depth: number;
}
