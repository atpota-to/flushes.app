/**
 * Our own app view of flushes, replies and reactions.
 *
 * These three collections used to be answered two different ways. Flushes came
 * out of Supabase, mirrored there by a firehose consumer; replies and reactions
 * were assembled at read time from Constellation (which knows *which* records
 * point at a flush) plus a `getRecord` against each author's PDS (which knows
 * what those records say), because the consumer carried only
 * `im.flushing.right.now` and was not ours to change.
 *
 * It is now, and it carries all three. That collapses a listing request plus
 * one PDS round trip per author — against servers we do not control, inside a
 * five-second budget that silently truncated a busy thread — into one indexed
 * query. A page of 25 flushes cost 75 outbound requests for its interaction
 * counts; it now costs one.
 *
 * Two consequences worth keeping in mind:
 *
 *  1. Our index knows only what the consumer saw. Constellation knew what the
 *     whole network saw. The consumer retries failed writes and holds its
 *     firehose cursor behind anything not yet durable, so the gap should stay
 *     closed — but "should" is doing work there, and a periodic reconciliation
 *     against Constellation is the check. See TODO.md.
 *  2. `indexAvailable` survives in the response shapes and changes meaning:
 *     it used to say "Constellation answered", now it says "the query ran".
 *     Clients read it the same way — false means an empty list is an outage
 *     rather than a quiet flush — so nothing on the client changes.
 */

import { createClient, type SupabaseClient } from '@supabase/supabase-js';

/**
 * Server-only. These tables are service-role (RLS on, no policies), so the key
 * here reads everything; it must never reach a browser bundle.
 */
if (typeof window !== 'undefined') {
  throw new Error('src/lib/flush-index.ts is server-only and must not be imported by client code');
}

export const FLUSHES_TABLE = 'flushing_records';
export const REPLIES_TABLE = 'flushing_replies';
export const REACTIONS_TABLE = 'flushing_reactions';

/**
 * The client, or null when credentials are absent (CI, a local checkout with no
 * `.env`). Null rather than a throw: the routes answer with `indexAvailable:
 * false`, which is exactly the "we could not ask" case they already model.
 */
export function flushIndex(): SupabaseClient | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
  // The new secret key (sb_secret_...) first; the legacy service_role JWT is the fallback.
  const key = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || '';
  if (!url || !key) return null;
  return createClient(url, key, { auth: { persistSession: false } });
}

/** One row of `flushing_replies`, as the API reads it. */
export interface ReplyRow {
  uri: string;
  cid: string;
  did: string;
  handle: string | null;
  text: string;
  emoji: string | null;
  root_uri: string;
  parent_uri: string;
  /**
   * When the reply entered the network. **Not** `created_at`: backdating is
   * not honoured for interactions, so what the record claims is stored but is
   * never what a thread is ordered by, nor what we report as its time.
   */
  sort_at: string;
}

/** One row of `flushing_reactions`, as the API reads it. */
export interface ReactionRow {
  uri: string;
  did: string;
  handle: string | null;
  emoji: string;
  subject_uri: string;
  /** As `ReplyRow.sort_at` — the commit time, not the claimed one. */
  sort_at: string;
}

export const REPLY_COLUMNS = 'uri, cid, did, handle, text, emoji, root_uri, parent_uri, sort_at';
export const REACTION_COLUMNS = 'uri, did, handle, emoji, subject_uri, sort_at';
