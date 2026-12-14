/**
 * "This was your 100th flush."
 *
 * For each requested at:// uri, the 1-based position of that flush among its
 * author's flushes, ordered by time. The client turns an ordinal into a badge
 * via `milestoneFor` in src/lib/milestones.ts — 1, every 100th, every 1000th,
 * and two numbers people will notice whether or not we mark them.
 *
 * Batched for the same reason `/api/flush/interactions` is: the feed renders a
 * page of rows at once, and a request per row is the shape that made
 * `/api/bluesky/stats` a liability before the audit. One call covers a page.
 *
 * A uri missing from the response means the index has no row for it — a flush
 * the firehose consumer has not caught up with, or one that was deleted. The
 * client renders no badge, which is the right answer for both.
 */

import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { parseAtUri } from '@/lib/types/flush';

const MAX_URIS = 25;
const CACHE_CONTROL = 'public, s-maxage=60, stale-while-revalidate=600';

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
// The new secret key (sb_secret_...) first; the legacy service_role JWT is the fallback.
const supabaseKey = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || '';

export async function GET(request: NextRequest) {
  const raw = request.nextUrl.searchParams.get('uris') || '';
  const uris = Array.from(
    new Set(
      raw
        .split(',')
        .map((u) => u.trim())
        .filter((u) => u.length > 0),
    ),
  );

  if (uris.length === 0) {
    return badRequest('At least one uri is required');
  }
  if (uris.length > MAX_URIS) {
    return badRequest(`At most ${MAX_URIS} uris per request`);
  }
  for (const uri of uris) {
    // Shape validation only. Unlike `/api/flush/interactions`, nothing here
    // becomes the target of an outbound request — the list is passed to
    // Postgres as a single parameterised text[] — so a uri for some other
    // collection is merely one that will not match a row, not a hazard.
    if (!parseAtUri(uri)) {
      return badRequest('Each uri must be an at:// uri');
    }
  }

  if (!supabaseUrl || !supabaseKey) {
    // No credentials (local dev, CI build). An empty map is the truthful
    // answer — "we know of no ordinals for these" — and the client already
    // treats a missing uri as "render no badge". Inventing placeholder
    // ordinals here would put a fake milestone on a real flush.
    return NextResponse.json({ ordinals: {} }, { headers: { 'Cache-Control': 'no-store' } });
  }

  try {
    const supabase = createClient(supabaseUrl, supabaseKey);
    const { data, error } = await supabase.rpc('get_flush_ordinals', { p_uris: uris });

    if (error) throw new Error(error.message);

    const ordinals = (data ?? {}) as Record<string, number>;

    return NextResponse.json({ ordinals }, { headers: { 'Cache-Control': CACHE_CONTROL } });
  } catch (error) {
    console.error('Error fetching flush ordinals:', error);
    return NextResponse.json(
      { error: 'Failed to fetch flush ordinals' },
      { status: 500, headers: { 'Cache-Control': 'no-store' } },
    );
  }
}

function badRequest(error: string) {
  return NextResponse.json({ error }, { status: 400, headers: { 'Cache-Control': 'no-store' } });
}
