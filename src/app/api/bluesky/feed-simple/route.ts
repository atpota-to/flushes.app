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
import { moderateText } from '@/lib/content-filter';
import { toFlushEntry, type FlushRow, type FlushEntry } from '@/lib/types/flush';

export const dynamic = 'force-dynamic';

const PAGE_SIZE = 20;

/*
 * Page one takes no viewer input. Everyone who opens the site gets the same
 * twenty rows, and this was the only route of the dozen here that told the CDN
 * not to keep them — no `Cache-Control` at all, plus a `fetchCache` opt-out
 * that governed `fetch()` calls this handler does not make. Origin Supabase
 * load therefore scaled one-to-one with home page views, on the busiest route
 * in the app.
 *
 * Ten seconds, because the feed is the one surface where staleness is visible
 * and because the live socket is what actually keeps it current: a reader with
 * a working Jetstream connection sees a new flush the moment it lands, whatever
 * this served a moment earlier.
 *
 * `force-dynamic` stays. It governs whether Next prerenders the route, not
 * whether the edge may hold the response — seven sibling routes here already
 * combine the two.
 */
const CACHE_CONTROL = 'public, s-maxage=10, stale-while-revalidate=60';

/*
 * A cursored page is a window into history that does not move: the rows below
 * some fixed point only change if an author deletes one. Same cursor, same
 * answer, for much longer than page one is worth holding.
 */
const OLDER_CACHE_CONTROL = 'public, s-maxage=300, stale-while-revalidate=3600';

/** Never hold a failure. The next request should get a real attempt. */
const ERROR_CACHE_CONTROL = 'no-store';

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
// The new secret key (sb_secret_...) first; the legacy service_role JWT is the fallback.
const supabaseKey = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || '';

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
    return NextResponse.json(
      { error: 'Server configuration error' },
      { status: 500, headers: { 'Cache-Control': ERROR_CACHE_CONTROL } },
    );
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

    // The only content gate on flush text. `moderateText` returns null for the
    // hide tier and asterisked text for the mask tier; removing the call
    // publishes unfiltered strangers' text on the site.
    const entries: FlushEntry[] = [];
    for (const row of rows) {
      if (typeof row.text !== 'string') continue;
      const text = moderateText(row.text);
      if (text === null) continue;
      // Removed: an override that replaced an unresolved handle with a
      // truncated DID like `e5cd12ab...`. It was meant as a display label, but
      // it travelled in the handle field, so the client linked it — `@e5cd12ab
      // ...` pointed at a profile page that 404s, and the row's timestamp
      // pointed at a permalink `normaliseIdentifier` rejects. `toFlushEntry`
      // now leaves the field null and the client abbreviates the DID at render
      // time, where it cannot be mistaken for something to put in a URL.
      entries.push({ ...toFlushEntry(row), text });
    }

    return NextResponse.json(
      { entries, nextCursor, source: 'keyset-chronological' },
      // Keyed on the parsed cursor rather than on the raw `before`, because
      // `parseCursor` returns null for anything it cannot read and the handler
      // then answers with page one. Keying on the parameter held those
      // page-one rows under the five-minute cursored policy.
      { headers: { 'Cache-Control': cursor ? OLDER_CACHE_CONTROL : CACHE_CONTROL } },
    );
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    console.error('Error in feed API:', message);
    return NextResponse.json(
      { error: 'Failed to fetch feed', message },
      { status: 500, headers: { 'Cache-Control': ERROR_CACHE_CONTROL } },
    );
  }
}
