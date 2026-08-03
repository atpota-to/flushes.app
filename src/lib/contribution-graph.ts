import type { DayCount } from './types/stats';

/**
 * Lays a list of per-day counts out as a GitHub-style contribution grid.
 *
 * Everything here is UTC, deliberately and without exception. `DayCount.date`
 * arrives as a `YYYY-MM-DD` string that Postgres produced with
 * `created_at::date` at UTC, so the only way to line a `Date` up with one of
 * those keys is to read it with the `getUTC*` family. A single `getMonth()` or
 * `getDate()` in this file would silently shift the whole grid by one column
 * for every viewer west of UTC — the bug would be invisible in CI, invisible
 * in London, and wrong in California. There is no local-time date arithmetic
 * anywhere below; day steps are plain millisecond addition, which is exact
 * precisely because UTC has no DST discontinuities to fall into.
 *
 * ## The geometry
 *
 * `weeks` is the number of *columns*, not the number of days. Columns run
 * Sunday→Saturday, and the last column is the week containing `today`, so the
 * grid is anchored to the right-hand edge the way a calendar heat map should
 * be. That fixes the rest:
 *
 *   grid  = weeks * 7 slots            (53 columns → 371 slots)
 *   range = (weeks - 1) * 7 + 1 days   (53 columns → 365 days, ending today)
 *
 * The six slots that separate those two numbers are the partial weeks at each
 * end: `today.getUTCDay()` empty slots before the range starts in column 0,
 * and `6 - today.getUTCDay()` after it ends in the final column. They are
 * `null`, not zero-count cells, because "this day is outside the window" and
 * "this day had no flushes" are different statements and the renderer draws
 * them differently — a null slot is blank space, a zero cell is a swatch.
 * Whichever weekday `today` is, exactly six slots are null and the two partial
 * weeks always account for all of them.
 *
 * ## Why `today` is a parameter
 *
 * So this function is a pure mapping from (days, today, weeks) to a grid, and
 * a test can assert the exact contents of a graph built for a Tuesday in March
 * without waiting for a Tuesday in March. Nothing here calls `new Date()`, and
 * nothing should start to.
 */

/** One rendered day. Only exists for dates inside the window. */
export interface GraphCell {
  /** YYYY-MM-DD in UTC — the same key shape as `DayCount.date`. */
  date: string;
  count: number;
  level: 0 | 1 | 2 | 3 | 4;
}

/** One column. Always exactly 7 entries, Sunday first; null = out of range. */
export interface GraphWeek {
  cells: (GraphCell | null)[];
}

export interface ContributionGraph {
  weeks: GraphWeek[];
  /** Sum of every in-range cell, so callers need not re-walk the grid. */
  totalInRange: number;
  /** Busiest single day in range; 0 when the range is empty. */
  maxCount: number;
  /** Which column each month name belongs above. */
  monthLabels: { weekIndex: number; label: string }[];
}

/** 53 columns ≈ one year plus the ragged edges. Matches the 371-day window
 *  that `get_flusher_profile_stats` returns, so nothing is fetched and then
 *  thrown away. */
export const DEFAULT_GRAPH_WEEKS = 53;

/** Asking for more columns than the RPC has data for would only pad the left
 *  edge with permanent zeroes, so the ceiling is the default rather than an
 *  arbitrary large number. */
const MAX_GRAPH_WEEKS = 53;

const MS_PER_DAY = 86_400_000;

/**
 * Month names as literals rather than `toLocaleString('default', ...)`.
 *
 * These labels are computed during SSR and again during hydration. An
 * environment-derived locale can differ between those two renders — the server
 * is whatever the host is configured for, the client is whatever the user set
 * — and React reports the mismatch as a hydration error. A fixed table renders
 * identically everywhere.
 */
const MONTH_NAMES = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
];

/**
 * Bucket a day's count into one of five shades.
 *
 * Bands are 0 / 1 / 2–3 / 4–6 / 7+. They are absolute rather than relative to
 * the user's own maximum on purpose: a scale normalised to `maxCount` makes
 * every profile look equally busy, which is exactly the comparison the grid is
 * supposed to support. Seven is the top band because roughly one flush a day
 * is the ordinary rhythm this app records, so a week's worth in one day is the
 * genuine outlier.
 */
export function contributionLevel(count: number): 0 | 1 | 2 | 3 | 4 {
  if (!Number.isFinite(count) || count <= 0) return 0;
  if (count >= 7) return 4;
  if (count >= 4) return 3;
  if (count >= 2) return 2;
  return 1;
}

/** Midnight UTC on the calendar day containing `d`, or null if `d` is an
 *  Invalid Date. Callers treat null as "render nothing" rather than throwing;
 *  a bad clock should not take a profile page down. */
function utcMidnightMs(d: Date): number | null {
  const t = d.getTime();
  if (!Number.isFinite(t)) return null;
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
}

/** Format a UTC timestamp as the `YYYY-MM-DD` key the counts map is built on.
 *  The year is padded to four digits so the key shape is stable even for the
 *  absurd dates this dataset is known to contain (one live row claims 1 AD). */
function toUtcDateKey(ms: number): string {
  const d = new Date(ms);
  return [
    String(d.getUTCFullYear()).padStart(4, '0'),
    String(d.getUTCMonth() + 1).padStart(2, '0'),
    String(d.getUTCDate()).padStart(2, '0'),
  ].join('-');
}

function normaliseColumns(weeks: number): number {
  if (!Number.isFinite(weeks)) return DEFAULT_GRAPH_WEEKS;
  const n = Math.floor(weeks);
  if (n < 1) return 1;
  if (n > MAX_GRAPH_WEEKS) return MAX_GRAPH_WEEKS;
  return n;
}

/**
 * Build the grid.
 *
 * `days` may arrive with gaps (the RPC omits zero days), out of order, or —
 * since it is ultimately derived from records other people wrote — with
 * nonsense counts. Missing days become zero cells, order is irrelevant because
 * lookup is by date key, and duplicate keys are summed rather than clobbering
 * one another.
 *
 * `weeks` is the number of columns and is **clamped to 1..53**, defaulting to
 * 53. The ceiling is not arbitrary: `get_flusher_profile_stats` returns a
 * 371-day window, which is exactly 53 columns, so a 60-column grid would not be
 * a longer history — it would be seven columns of permanent zeroes that read as
 * "this person stopped flushing last spring". A non-finite `weeks` falls back
 * to the default rather than producing an empty grid.
 */
export function buildContributionGraph(
  days: DayCount[],
  today: Date,
  weeks: number = DEFAULT_GRAPH_WEEKS,
): ContributionGraph {
  const todayMs = utcMidnightMs(today);
  if (todayMs === null) {
    return { weeks: [], totalInRange: 0, maxCount: 0, monthLabels: [] };
  }

  const columns = normaliseColumns(weeks);

  const counts = new Map<string, number>();
  for (const day of days ?? []) {
    const n = Number(day?.count);
    if (!Number.isFinite(n) || n <= 0) continue;
    counts.set(day.date, (counts.get(day.date) ?? 0) + n);
  }

  // 0 = Sunday. This one number decides the whole layout: it is how far into
  // its column `today` sits, which is both the number of null slots before the
  // range opens and (as 6 - it) the number after it closes.
  const todayDow = new Date(todayMs).getUTCDay();

  const rangeStartMs = todayMs - (columns - 1) * 7 * MS_PER_DAY;
  const gridStartMs = rangeStartMs - todayDow * MS_PER_DAY;

  const weeksOut: GraphWeek[] = [];
  const monthLabels: { weekIndex: number; label: string }[] = [];
  let totalInRange = 0;
  let maxCount = 0;

  // -1 rather than the first column's month, so column 0 always gets a label.
  // It is the first week its month appears in, and dropping it would leave the
  // left edge of the grid unlabelled.
  let labelledMonth = -1;

  for (let week = 0; week < columns; week += 1) {
    const sundayMs = gridStartMs + week * 7 * MS_PER_DAY;
    const cells: (GraphCell | null)[] = [];

    for (let dow = 0; dow < 7; dow += 1) {
      const ms = sundayMs + dow * MS_PER_DAY;
      if (ms < rangeStartMs || ms > todayMs) {
        cells.push(null);
        continue;
      }
      const date = toUtcDateKey(ms);
      const count = counts.get(date) ?? 0;
      totalInRange += count;
      if (count > maxCount) maxCount = count;
      cells.push({ date, count, level: contributionLevel(count) });
    }

    weeksOut.push({ cells });

    // The label goes on the first column whose *Sunday* lands in a new month,
    // which is what makes the label line up with the top of the column rather
    // than floating over whichever row happens to hold the 1st. Months are at
    // least 28 days, so a weekly step can never skip one.
    const sundayMonth = new Date(sundayMs).getUTCMonth();
    if (sundayMonth !== labelledMonth) {
      monthLabels.push({ weekIndex: week, label: MONTH_NAMES[sundayMonth] });
      labelledMonth = sundayMonth;
    }
  }

  return { weeks: weeksOut, totalInRange, maxCount, monthLabels };
}
