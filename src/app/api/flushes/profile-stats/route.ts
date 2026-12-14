/**
 * Everything the profile page shows about one flusher, in one request.
 *
 * The streak, the contribution graph, the histograms and the buddy list are
 * all derived from the same set of rows, so they are computed together in
 * Postgres by `get_flusher_profile_stats()` rather than assembled here. The
 * shape it returns is `ProfileStats` minus `handle`; see the
 * get_flusher_profile_stats migration for why each field is calculated the way
 * it is.
 *
 * The profile page keeps a second data source — it crawls the user's own PDS
 * for the flush list itself — and that one stays authoritative for "what did
 * they write". This route is authoritative for "how much, when, and with
 * whom", because those questions need the whole index, not one repo.
 */

import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { FLUSH_EMOJIS, isAllowedEmoji } from '@/lib/flush-emoji';
import { resolveDidToHandleCached } from '@/lib/pds';
import type { DayCount, ProfileStats } from '@/lib/types/stats';

// No `export const revalidate` — see the note in `api/flush/interactions`.
// This handler reads `did` off the query string, so the route is dynamic and
// the timer never applied; CACHE_CONTROL is the real tier.
const CACHE_CONTROL = 'public, s-maxage=300, stale-while-revalidate=600';

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
// The new secret key (sb_secret_...) first; the legacy service_role JWT is the fallback.
const supabaseKey = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || '';

/**
 * What the RPC hands back. `handle` is filled in below rather than by SQL: the
 * `handle` column on `flushing_records` is denormalised by the firehose
 * consumer from whatever it saw at ingest time, is frequently the literal
 * string 'unknown', and goes stale the moment someone renames themselves.
 */
type RpcProfileStats = Omit<ProfileStats, 'handle'>;

export async function GET(request: NextRequest) {
  const did = request.nextUrl.searchParams.get('did');

  // A DID is the only thing this route accepts. The length cap matches the one
  // `api/bluesky/profile` applies — long enough for any real did:plc or
  // did:web, short enough that nobody is using this parameter as a payload.
  if (!did || !did.startsWith('did:') || did.length > 256) {
    return NextResponse.json(
      { error: 'Expected a did' },
      { status: 400, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  if (!supabaseUrl || !supabaseKey) {
    // No credentials (local dev, CI build): serve shaped placeholder data
    // rather than failing the page.
    return NextResponse.json(mockProfileStats(did), {
      headers: { 'Cache-Control': 'no-store' },
    });
  }

  // Bounds the handle resolution, which is two outbound requests to hosts we
  // don't run. The aggregate itself is the thing the caller actually wants, so
  // a slow plc.directory must not be able to hold the invocation open.
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);

  try {
    const supabase = createClient(supabaseUrl, supabaseKey);

    // Concurrent, not sequential: the two have nothing to say to each other,
    // and the handle lookup is usually the slower of the pair.
    const [rpc, handle] = await Promise.all([
      supabase.rpc('get_flusher_profile_stats', { p_did: did }),
      // The handle is decoration on a page that already knows who it is about.
      // Losing it must not cost the caller their stats, so failures collapse to
      // null here instead of reaching the catch below.
      resolveDidToHandleCached(did, controller.signal).catch(() => null),
    ]);

    if (rpc.error) throw new Error(rpc.error.message);
    // The function returns the zero-valued object for a DID it has never seen,
    // so a null body here means something structural — a failed deploy, a
    // renamed function — and should surface as a 500 rather than as a profile
    // that quietly claims nobody has ever flushed.
    if (!rpc.data) throw new Error('get_flusher_profile_stats returned no data');

    const stats = rpc.data as RpcProfileStats;

    const payload: ProfileStats = {
      ...stats,
      handle,
      // Same reasoning as /api/bluesky/stats: the emoji allowlist lives in
      // TypeScript, so filtering happens here rather than in SQL. One source of
      // truth beats two that must be kept in step — and a record body is
      // untrusted input, so the index does contain emoji we never offered.
      emojiStats: (stats.emojiStats ?? []).filter((e) => isAllowedEmoji(e.emoji)),
    };

    return NextResponse.json(payload, { headers: { 'Cache-Control': CACHE_CONTROL } });
  } catch (error) {
    console.error('Error fetching profile stats:', error);
    return NextResponse.json(
      { error: 'Failed to fetch profile stats' },
      { status: 500, headers: { 'Cache-Control': 'no-store' } },
    );
  } finally {
    clearTimeout(timeout);
  }
}

/**
 * Placeholder data for builds with no database.
 *
 * Deliberately not memoised per DID the way `/api/bluesky/stats` memoises its
 * single global object: that cache is one entry, this one would grow a row per
 * DID anyone ever asked about and never shed it. The `s-maxage` above is where
 * repeat views are absorbed.
 *
 * The numbers below are internally consistent — the histograms and the day
 * counts each sum to `totalCount` — because the derivation libraries that
 * consume this (achievements, the contribution graph) are the things a CI build
 * is actually exercising, and inconsistent placeholder data would make them
 * render nonsense that looks like a bug.
 */
function mockProfileStats(did: string): ProfileStats {
  const days: DayCount[] = [];
  const today = new Date();
  const startOfTodayUtc = Date.UTC(
    today.getUTCFullYear(),
    today.getUTCMonth(),
    today.getUTCDate(),
  );

  // 40 days back, with a gap at day 12 so the streak logic has something to
  // find: the run ending today is 12 days long, the longest is the 27 before
  // the gap.
  let total = 0;
  for (let back = 39; back >= 0; back--) {
    if (back === 12) continue;
    const d = new Date(startOfTodayUtc - back * 86_400_000);
    const count = (back % 3) + 1;
    total += count;
    days.push({ date: d.toISOString().slice(0, 10), count });
  }

  const hourHistogram = new Array<number>(24).fill(0);
  const weekdayHistogram = new Array<number>(7).fill(0);
  for (let i = 0; i < total; i++) {
    hourHistogram[(i * 7) % 24] += 1;
    weekdayHistogram[i % 7] += 1;
  }

  const emojiStats = FLUSH_EMOJIS.slice(0, 6).map((emoji, i) => ({
    emoji,
    count: Math.max(1, Math.round(total / (i + 2))),
  }));

  return {
    did,
    handle: 'mock.example.com',
    totalCount: total,
    firstFlushAt: new Date(startOfTodayUtc - 39 * 86_400_000).toISOString(),
    lastFlushAt: new Date(startOfTodayUtc).toISOString(),
    days,
    currentStreak: 12,
    longestStreak: 27,
    streakActiveToday: true,
    hourHistogram,
    weekdayHistogram,
    emojiStats,
    buddies: [
      {
        did: 'did:plc:mock1',
        handle: 'mock1.example.com',
        syncCount: 7,
        lastSyncAt: new Date(startOfTodayUtc).toISOString(),
      },
      {
        did: 'did:plc:mock2',
        handle: 'mock2.example.com',
        syncCount: 4,
        lastSyncAt: new Date(startOfTodayUtc - 3 * 86_400_000).toISOString(),
      },
      // A buddy the index knows only as a DID, so the UI's "no handle" branch
      // gets exercised in a build with no database.
      {
        did: 'did:plc:mock3',
        handle: null,
        syncCount: 2,
        lastSyncAt: new Date(startOfTodayUtc - 9 * 86_400_000).toISOString(),
      },
    ],
  };
}
