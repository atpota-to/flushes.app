/** One day in the contribution graph. */
export interface DayCount {
  /** YYYY-MM-DD in UTC. */
  date: string;
  count: number;
}

/** Someone who repeatedly flushes at the same time as this user. */
export interface FlushBuddy {
  did: string;
  handle: string | null;
  /** Times the two flushed within BUDDY_WINDOW_MINUTES of each other. */
  syncCount: number;
  lastSyncAt: string;
}

/** Everything /api/flushes/profile-stats knows about one flusher. */
export interface ProfileStats {
  did: string;
  handle: string | null;
  totalCount: number;
  firstFlushAt: string | null;
  lastFlushAt: string | null;
  /** Days with at least one flush, ascending. Zero days are omitted. */
  days: DayCount[];
  currentStreak: number;
  longestStreak: number;
  /** True when the current streak includes today (UTC). */
  streakActiveToday: boolean;
  /** 24 buckets, index = UTC hour. */
  hourHistogram: number[];
  /** 7 buckets, index 0 = Sunday, UTC. */
  weekdayHistogram: number[];
  emojiStats: { emoji: string; count: number }[];
  buddies: FlushBuddy[];
}

/**
 * One row of the /stats leaderboard.
 *
 * Shared between the route and the page for the same reason `EmojiTrend` is:
 * the board is two lists now — all time and the last 30 days — and a shape
 * written out inline at each end is a shape that can drift at one end.
 */
export interface LeaderboardEntry {
  did: string;
  count: number;
  handle?: string;
}

/** Month-over-month movement for one emoji. */
export interface EmojiTrend {
  emoji: string;
  /** Uses in the last 30 days. */
  count: number;
  /** Uses in the 30 days before that. */
  prevCount: number;
  /** count - prevCount. */
  delta: number;
  /** Percent change, or null when prevCount is 0 (no baseline). */
  pctChange: number | null;
}
