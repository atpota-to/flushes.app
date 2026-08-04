/**
 * Global stats for the /stats page.
 *
 * This route used to be 620 lines. Per request — with `force-dynamic` and
 * `force-no-store` set, and a `_t=` cachebuster added by the client — it paged
 * the entire flushing_records table twice over the network, accumulated both
 * scans with `all = [...all, ...page]` (quadratic copying), and then issued up
 * to ~1,500 outbound requests to plc.directory and third-party PDSes to
 * compute "true" per-user counts for the leaderboard. Being unauthenticated,
 * one `while true; do curl; done` from a single host was enough to exhaust the
 * function's memory, run up Supabase egress, and use this deployment to hammer
 * other people's servers.
 *
 * All of that aggregation now happens in Postgres, in a single grouped scan,
 * behind the `get_flushing_stats()` function (see the flushing_stats_rollup
 * migration). The route is one RPC call and a filter.
 *
 * The leaderboard's `count` is now the indexed count rather than a live crawl
 * of each user's PDS. The crawl was the single most expensive thing here and
 * it does not belong on a page view; re-introducing it as a scheduled job that
 * writes its result back to the database is tracked in TODO.md.
 */

import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { FLUSH_EMOJIS, isAllowedEmoji } from '@/lib/flush-emoji';
import type { EmojiTrend } from '@/lib/types/stats';

export const revalidate = 300;

const CACHE_TTL_MS = 5 * 60 * 1000;
const CACHE_CONTROL = 'public, s-maxage=300, stale-while-revalidate=600';

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY || '';

type EmojiStat = { emoji: string; count: number };

type Stats = {
  totalCount: number;
  flushesPerDay: number;
  chartData: { date: string; count: number }[];
  leaderboard: { did: string; count: number; handle?: string }[];
  totalFlushers: number;
  monthlyActiveFlushers: number;
  dailyActiveFlushers: number;
  emojiStats: EmojiStat[];
  /** Last 30 days against the 30 before, most-moved first. */
  emojiTrends: EmojiTrend[];
};

let memo: { at: number; payload: Stats } | null = null;

export async function GET() {
  if (memo && Date.now() - memo.at < CACHE_TTL_MS) {
    return NextResponse.json(memo.payload, {
      headers: { 'Cache-Control': CACHE_CONTROL, 'X-Cache': 'HIT' },
    });
  }

  if (!supabaseUrl || !supabaseKey) {
    // No credentials (local dev, CI build): serve shaped placeholder data
    // rather than failing the page.
    return NextResponse.json(mockStats(), {
      headers: { 'Cache-Control': 'no-store' },
    });
  }

  try {
    const supabase = createClient(supabaseUrl, supabaseKey);
    const { data, error } = await supabase.rpc('get_flushing_stats');

    if (error) throw new Error(error.message);

    const stats = data as Stats;

    // The emoji allowlist lives in TypeScript, so filtering happens here rather
    // than in SQL: one source of truth beats two that must be kept in step.
    const payload: Stats = {
      ...stats,
      emojiStats: (stats.emojiStats ?? []).filter((e) => isAllowedEmoji(e.emoji)),
      // Filtered against the same allowlist for the same reason. It matters
      // slightly more here: a trend row is ranked by how much it moved, so a
      // single stray emoji nobody can post would sort straight to the top of
      // the "biggest movers" list.
      emojiTrends: (stats.emojiTrends ?? []).filter((e) => isAllowedEmoji(e.emoji)),
    };

    memo = { at: Date.now(), payload };
    return NextResponse.json(payload, {
      headers: { 'Cache-Control': CACHE_CONTROL, 'X-Cache': 'MISS' },
    });
  } catch (error) {
    console.error('Error fetching stats:', error);
    return NextResponse.json(
      { error: 'Failed to fetch stats' },
      { status: 500, headers: { 'Cache-Control': 'no-store' } },
    );
  }
}

function mockStats(): Stats {
  const months: { date: string; count: number }[] = [];
  const now = new Date();
  for (let i = 11; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    months.push({
      date: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`,
      count: 10 + i,
    });
  }
  return {
    totalCount: 42,
    flushesPerDay: 3.5,
    chartData: months,
    leaderboard: Array.from({ length: 10 }, (_, i) => ({
      did: `did:plc:mock${i + 1}`,
      count: 10 - i,
      handle: `mock${i + 1}.example.com`,
    })),
    totalFlushers: 28,
    monthlyActiveFlushers: 18,
    dailyActiveFlushers: 5.2,
    emojiStats: FLUSH_EMOJIS.slice(0, 8).map((emoji, i) => ({
      emoji,
      count: 20 - i,
    })),
    // Covers the three cases the trend UI has to render: a rise, a fall, and
    // an emoji with no prior-window baseline, where `pctChange` is null and
    // the client shows "new" rather than a division by zero. Already sorted by
    // abs(delta) descending, the way the SQL returns it.
    emojiTrends: mockTrends([
      [0, 24, 8],
      [1, 3, 15],
      [2, 9, 0],
      [3, 11, 6],
      [4, 4, 7],
      [5, 2, 1],
    ]),
  };
}

/** [emoji index, this window, previous window] -> EmojiTrend, deltas filled in. */
function mockTrends(rows: [number, number, number][]): EmojiTrend[] {
  return rows.map(([index, count, prevCount]) => ({
    emoji: FLUSH_EMOJIS[index],
    count,
    prevCount,
    delta: count - prevCount,
    pctChange:
      prevCount === 0 ? null : Math.round(((count - prevCount) / prevCount) * 1000) / 10,
  }));
}
