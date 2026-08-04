/**
 * One page of the feed, newest first.
 *
 * "Newest" used to mean `id DESC`, which is insertion order. That equals
 * chronological order only while ingest is strictly live, and ingest is not: a
 * replay after a consumer restart, a backfill, or an author writing records
 * with backdated `createdAt` all insert rows whose id says "newest" and whose
 * timestamp says otherwise. Four such rows landed on 2026-08-04 and put two of
 * the previous evening's flushes above that morning's. Renumbering the table
 * fixed it the previous time and did not stop it recurring, because
 * renumbering treats the symptom.
 *
 * Ordering now happens in `get_flush_feed()` on `sort_at` — the record's own
 * timestamp, checked against `indexed_at` and replaced by it when implausible,
 * maintained by a trigger so every reader agrees. See
 * `sql/add_flushing_chronological_feed.sql` in the anisota repo.
 *
 * Pagination is **keyset**, not offset, and the cursor is `(sort_at, id)`
 * rather than `id`: paginating with `id < :cursor` on a list that is not
 * ordered by id skips rows and repeats others. `id` is the tiebreaker that
 * makes the order total — rows already share a `sort_at` to the second, and a
 * cursor over a non-unique key silently drops whatever shares its boundary.
 *
 * The cursor is opaque and comes back as `nextCursor`; clients pass it back
 * verbatim. It used to be a raw database id that the client dug out of the last
 * row it held, which meant the client needed to know the ordering, and needed a
 * special case for live rows that have no id yet.
 */

import { NextRequest, NextResponse } from 'next/server';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { containsBannedWords, sanitizeText } from '@/lib/content-filter';
import { toFlushEntry, type FlushRow, type FlushEntry } from '@/lib/types/flush';

export const dynamic = 'force-dynamic';
export const fetchCache = 'force-no-store';

const PAGE_SIZE = 20;

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY || '';

/** `<iso8601>~<id>`. `~` is URL-unreserved and cannot occur in a timestamp. */
type Cursor = { sortAt: string; id: number };

function encodeCursor(row: FlushRow): string | null {
  const id = Number(row.id);
  if (!row.sort_at || !Number.isFinite(id)) return null;
  return `${row.sort_at}~${id}`;
}

/**
 * Parse a cursor, tolerating the one this route used to hand out.
 *
 * A bare integer is a pre-keyset cursor from an open tab or a bookmarked
 * request. Rejecting it would break a client mid-scroll for as long as its
 * session lasts, so it is resolved to that row's `(sort_at, id)` and the walk
 * continues from the right place. Anything else unparseable starts from the
 * top, which is a worse answer than the caller wanted but never a wrong page.
 */
async function parseCursor(raw: string | null, supabase: SupabaseClient): Promise<Cursor | null> {
  if (!raw) return null;

  const split = raw.lastIndexOf('~');
  if (split > 0) {
    const sortAt = raw.slice(0, split);
    const id = Number(raw.slice(split + 1));
    if (Number.isFinite(id) && !Number.isNaN(Date.parse(sortAt))) return { sortAt, id };
    return null;
  }

  const legacyId = Number(raw);
  if (!Number.isInteger(legacyId)) return null;

  const { data } = await supabase
    .from('flushing_records')
    .select('sort_at, id')
    .eq('id', legacyId)
    .limit(1);

  const row = data?.[0] as { sort_at?: string; id?: number } | undefined;
  if (!row?.sort_at) return null;
  return { sortAt: row.sort_at, id: legacyId };
}

export async function GET(request: NextRequest) {
  if (!supabaseUrl || !supabaseKey) {
    console.error('Missing Supabase credentials');
    return NextResponse.json({ error: 'Server configuration error' }, { status: 500 });
  }

  try {
    const supabase = createClient(supabaseUrl, supabaseKey);
    const cursor = await parseCursor(request.nextUrl.searchParams.get('before'), supabase);

    const { data, error } = await supabase.rpc('get_flush_feed', {
      before_sort_at: cursor?.sortAt ?? null,
      before_id: cursor?.id ?? null,
      page_size: PAGE_SIZE,
    });

    if (error) throw new Error(`Database query error: ${error.message}`);

    const rows = (data ?? []) as FlushRow[];

    // The cursor comes from the last row the *database* returned, not the last
    // one that survives the filter below. Building it from the filtered list
    // would restart the next page above rows this page already covered, and
    // hand the client duplicates.
    const last = rows[rows.length - 1];
    // A short page is the end of the table. A full page that filters down to
    // nothing still has a cursor, so the client keeps walking instead of
    // deciding it has reached the bottom.
    const nextCursor = rows.length < PAGE_SIZE ? null : last ? encodeCursor(last) : null;

    // The only content gate on flush text. `containsBannedWords` drops the row
    // outright and `sanitizeText` scrubs what survives; removing either
    // publishes unfiltered strangers' text on the site.
    const entries: FlushEntry[] = rows
      .filter((row) => typeof row.text === 'string' && !containsBannedWords(row.text))
      .map((row) => {
        const entry = toFlushEntry(row);
        return {
          ...entry,
          // A handle the consumer could not resolve renders as a truncated DID
          // rather than the word "unknown".
          authorHandle:
            row.handle ||
            (row.did.startsWith('did:plc:')
              ? `${row.did.substring(8, 16)}...`
              : `${row.did.substring(0, 8)}...`),
          text: sanitizeText(row.text),
        };
      });

    return NextResponse.json({ entries, nextCursor, source: 'keyset-chronological' });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    console.error('Error in feed API:', message);
    return NextResponse.json({ error: 'Failed to fetch feed', message }, { status: 500 });
  }
}
