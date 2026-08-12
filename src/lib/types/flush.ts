/**
 * The one place a flush is described.
 *
 * This record was previously redeclared across the app under two incompatible
 * field conventions — `authorDid`/`createdAt` on the client, `did`/`created_at`
 * on the server and profile pages — which is why the byte-identical edit and
 * delete handlers on two different pages still needed a one-word change
 * between them, and why a value copied from one surface to another silently
 * arrived as undefined.
 *
 * Three shapes, one direction of travel:
 *
 *   FlushRecord  what lives in the user's repo (the lexicon)
 *   FlushRow     what the firehose worker writes to Supabase
 *   FlushEntry   what the API returns and the UI renders
 */

/**
 * The on-wire lexicon record: im.flushing.right.now.
 * Mirrors lexicons/im/flushing/right/now.json.
 */
export interface FlushRecord {
  $type: 'im.flushing.right.now';
  text: string;
  emoji: string;
  createdAt: string;
}

/** A row in the Supabase `flushing_records` table. */
export interface FlushRow {
  id: string | number;
  uri: string;
  cid: string;
  did: string;
  text: string;
  emoji: string;
  created_at: string;
  /**
   * The sanitised `created_at` the feed orders and paginates on, maintained by
   * a trigger. `created_at` is client-declared and one live row claims
   * 0001-01-01; this is the value that has been checked against `indexed_at`.
   */
  sort_at?: string;
  /** Denormalised onto the row by the firehose worker; may be 'unknown'. */
  handle?: string;
}

/** The shape the API hands to the client, and the one the UI renders. */
export interface FlushEntry {
  id: string | number;
  uri: string;
  cid: string;
  authorDid: string;
  /**
   * Null when the worker could not resolve one, matching `HydratedReply` and
   * `HydratedReaction`. Was `string`, which forced every producer to invent a
   * placeholder and every consumer to guess which placeholder it had got: the
   * literal `'unknown'`, a bare DID, or the `e5cd12ab...` abbreviation the feed
   * route built. Render it through `authorName` in `flush-text.ts`.
   */
  authorHandle: string | null;
  text: string;
  emoji: string;
  createdAt: string;
  /**
   * The key the feed is sorted by — present on rows that came from the index,
   * absent on rows this tab created moments ago (a live Jetstream arrival, an
   * optimistic write). `src/lib/flush-order.ts` handles both.
   */
  sortAt?: string;
}

/** Map a stored row onto the client shape. */
export function toFlushEntry(row: FlushRow): FlushEntry {
  return {
    id: row.id,
    uri: row.uri,
    cid: row.cid,
    authorDid: row.did,
    // The same null-for-unresolved mapping the reactions and replies routes
    // already do, rather than a third encoding.
    authorHandle: row.handle && row.handle !== 'unknown' ? row.handle : null,
    text: row.text,
    emoji: row.emoji,
    createdAt: row.created_at,
    sortAt: row.sort_at,
  };
}

/** Parse an at:// URI into its parts, or null if it isn't one. */
export function parseAtUri(
  uri: string,
): { repo: string; collection: string; rkey: string } | null {
  if (!uri.startsWith('at://')) return null;
  const parts = uri.slice('at://'.length).split('/');
  if (parts.length !== 3 || parts.some((p) => !p)) return null;
  return { repo: parts[0], collection: parts[1], rkey: parts[2] };
}
