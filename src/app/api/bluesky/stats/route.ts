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
import type { EmojiTrend, LeaderboardEntry } from '@/lib/types/stats';

export const revalidate = 300;

const CACHE_TTL_MS = 5 * 60 * 1000;
const CACHE_CONTROL = 'public, s-maxage=300, stale-while-revalidate=600';

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
// The new secret key (sb_secret_...) first; the legacy service_role JWT is the fallback.
const supabaseKey = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || '';

type EmojiStat = { emoji: string; count: number };

/**
 * Three of these keys are optional, and all three for the same reason: the RPC
 * is deployed to Postgres separately from this app, so between the two deploys
 * — in either order — the payload is one version of `get_flushing_stats()` and
 * the page is another. Marking them optional makes that window a type error at
 * every read site rather than an `undefined` rendered as a stat, and the page
 * hides the tile and the toggle they feed when they are absent.
 */
type Stats = {
  totalCount: number;
  flushesPerDay: number;
  chartData: { date: string; count: number }[];
  /** All time, top 20: ten rows plus the ten runners-up behind the disclosure. */
  leaderboard: LeaderboardEntry[];
  /** The same board counted over the last 30 days. */
  leaderboard30d?: LeaderboardEntry[];
  totalFlushers: number;
  monthlyActiveFlushers: number;
  dailyActiveFlushers: number;
  /** People whose *first* flush landed in the last 30 days. */
  newFlushers?: number;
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
    // Twenty rows, because ten of them sit behind the runners-up disclosure and
    // a mock that stopped at ten would leave that control unreachable locally.
    leaderboard: mockBoard(20, 30, 0),
    // Shorter and offset, so switching the window visibly reorders the board
    // instead of redrawing the same ten names in the same order.
    leaderboard30d: mockBoard(13, 14, 3),
    totalFlushers: 28,
    monthlyActiveFlushers: 18,
    dailyActiveFlushers: 5.2,
    newFlushers: 6,
    // Past the eleven the breakdown shows before it truncates, so the "•••"
    // card is reachable in local development too.
    emojiStats: FLUSH_EMOJIS.slice(0, 26).map((emoji, i) => ({
      emoji,
      count: 60 - i * 2,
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

/**
 * `n` placeholder flushers counting down from `top`, so the board is strictly
 * descending the way the RPC's is. `offset` rotates which mock identity holds
 * which rank, which is the only thing that makes the two boards distinguishable
 * from each other on screen.
 */
function mockBoard(n: number, top: number, offset: number): LeaderboardEntry[] {
  return Array.from({ length: n }, (_, i) => {
    const who = ((i + offset) % 20) + 1;
    return {
      did: `did:plc:mock${who}`,
      count: top - i,
      handle: `mock${who}.example.com`,
    };
  });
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
