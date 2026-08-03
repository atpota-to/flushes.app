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
 * The window is stated in **days** and the columns are derived from it, which
 * is the opposite of how this file used to read. Columns run Sunday→Saturday,
 * the last column is the week containing `today`, and the grid is padded out to
 * whole weeks at both ends:
 *
 *   range   = rangeDays, ending today          (365 → a year)
 *   grid    = range + leading pad + trailing pad, always a multiple of 7
 *   columns = grid / 7                         (365 days → 53 columns)
 *
 * The pad slots are `null`, not zero-count cells, because "this day is outside
 * the window" and "this day had no flushes" are different statements and the
 * renderer draws them differently — a null slot is blank space, a zero cell is
 * a swatch. At 365 days the two pads always come to six between them, whatever
 * weekday `today` is, because 365 is 52 weeks plus a day.
 *
 * Stating the range first is what stops the two numbers drifting apart. When
 * the column count was the constant, the range was a thing you had to derive to
 * find out — `(weeks - 1) * 7 + 1` — and the derivation quietly disagreed with
 * the window the data was fetched over. See `GRAPH_RANGE_DAYS`.
 *
 * ## Why `today` is a parameter
 *
 * So this function is a pure mapping from (days, today, rangeDays) to a grid, and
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
  /**
   * Days the grid actually covers — the window `totalInRange` is a total *of*.
   * Returned rather than left to be inferred from the column count so that any
   * surface printing the total can print the window in the same breath.
   */
  rangeDays: number;
}

/**
 * The window the graph draws: one year, ending today.
 *
 * This is the number the UI names ("595 in the last year"), and it is the only
 * definition of the window in the client. It used to be expressed as 53
 * *columns*, from which the range had to be worked back out as
 * `(53 - 1) * 7 + 1 = 365` — and that indirection is how the defect below
 * survived a review.
 *
 * ## The 371 / 365 mismatch
 *
 * `get_flusher_profile_stats` returns `days[]` over a **371-day** window (53×7,
 * the column count read as if it were a day count). The grid has only ever
 * drawn 365 of them, so the six oldest days the RPC sends have always been
 * dropped on the floor. On a live account measured on 2026-08-03 that is a real
 * discrepancy and not a rounding: the RPC's `days[]` sums to 605, the grid draws
 * 595, and the account's true all-time total is 720.
 *
 * A previous reviewer found this and corrected the *comment* — the prose here
 * used to explain the six-day overshoot as deliberate. It was not deliberate,
 * it was arithmetic that had come apart, and describing it accurately did not
 * stop ten flushes going missing between the fetch and the picture.
 *
 * The durable fix is in SQL: `days[]` should cover 365 days, not 371. That is
 * one line of a migration and is not this file's to make. Until it is made, the
 * client closes the gap at the seam instead — `daysInGraphWindow` below trims
 * the RPC's array to exactly this window as it arrives, so the discarded days
 * are discarded once, in the open, and no surface can total a window it is not
 * drawing. Both halves are then talking about the same 365 days.
 */
export const GRAPH_RANGE_DAYS = 365;

/**
 * The widest window the data can support: `get_flusher_profile_stats` sends
 * 371 days and nothing can conjure a 372nd. Anything past this would pad the
 * left edge with permanent zeroes that read as "this person stopped flushing".
 */
const MAX_RANGE_DAYS = 371;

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

function normaliseRange(rangeDays: number): number {
  if (!Number.isFinite(rangeDays)) return GRAPH_RANGE_DAYS;
  const n = Math.floor(rangeDays);
  if (n < 1) return 1;
  if (n > MAX_RANGE_DAYS) return MAX_RANGE_DAYS;
  return n;
}

/**
 * The `YYYY-MM-DD` keys of the first and last day the grid will draw.
 *
 * Exported so a caller can cut a fetched array down to the window before it
 * reaches state, rather than handing the grid more than it draws and trusting
 * it to ignore the rest. Null when `today` is an Invalid Date, which is the one
 * case where there is no window to speak of.
 */
export function graphWindow(
  today: Date,
  rangeDays: number = GRAPH_RANGE_DAYS,
): { first: string; last: string } | null {
  const todayMs = utcMidnightMs(today);
  if (todayMs === null) return null;
  const range = normaliseRange(rangeDays);
  return {
    first: toUtcDateKey(todayMs - (range - 1) * MS_PER_DAY),
    last: toUtcDateKey(todayMs),
  };
}

/**
 * The subset of `days` the grid will actually draw.
 *
 * `get_flusher_profile_stats` sends a wider window than the grid renders — see
 * `GRAPH_RANGE_DAYS` — and an array that reaches further back than the picture
 * is an invitation to total it and print a number the picture contradicts. This
 * is where that array stops being wider.
 *
 * Comparison is lexicographic on the `YYYY-MM-DD` keys, which is exactly
 * chronological because every field is zero-padded to a fixed width (including
 * the year, per `toUtcDateKey` — this dataset contains a row claiming 1 AD).
 * An unparseable or absent key is dropped: it cannot be placed on the grid
 * either, so keeping it would only let it be counted somewhere the grid is not.
 */
export function daysInGraphWindow(
  days: DayCount[],
  today: Date,
  rangeDays: number = GRAPH_RANGE_DAYS,
): DayCount[] {
  const window = graphWindow(today, rangeDays);
  if (window === null) return [];
  return (days ?? []).filter(
    (day) =>
      typeof day?.date === 'string' && day.date >= window.first && day.date <= window.last,
  );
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
 * `rangeDays` is the length of the window in days and is **clamped to 1..371**,
 * defaulting to `GRAPH_RANGE_DAYS`. The ceiling is the RPC's own window: asking
 * for more history than was fetched does not produce more history, it produces
 * columns of permanent zeroes that read as "this person stopped flushing last
 * spring". A non-finite `rangeDays` falls back to the default rather than
 * producing an empty grid.
 */
export function buildContributionGraph(
  days: DayCount[],
  today: Date,
  rangeDays: number = GRAPH_RANGE_DAYS,
): ContributionGraph {
  const todayMs = utcMidnightMs(today);
  if (todayMs === null) {
    return { weeks: [], totalInRange: 0, maxCount: 0, monthLabels: [], rangeDays: 0 };
  }

  const range = normaliseRange(rangeDays);

  const counts = new Map<string, number>();
  for (const day of days ?? []) {
    const n = Number(day?.count);
    if (!Number.isFinite(n) || n <= 0) continue;
    counts.set(day.date, (counts.get(day.date) ?? 0) + n);
  }

  // 0 = Sunday, for each end of the range. `todayDow` decides how many slots
  // trail the last column past today; `startDow` decides how many lead the
  // first column in before the range opens. At a 365-day range they are the
  // same number — 365 is 52 weeks and a day, so the range starts on the same
  // weekday it ends — but the layout does not depend on that, and any other
  // range would have two different pads.
  const todayMsDow = new Date(todayMs).getUTCDay();

  const rangeStartMs = todayMs - (range - 1) * MS_PER_DAY;
  const startDow = new Date(rangeStartMs).getUTCDay();
  const gridStartMs = rangeStartMs - startDow * MS_PER_DAY;

  // Sunday of the range's first week through Saturday of its last: a whole
  // number of weeks by construction, so the division is exact.
  const columns = (range + startDow + (6 - todayMsDow)) / 7;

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
    let firstVisibleMs: number | null = null;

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
      if (firstVisibleMs === null) firstVisibleMs = ms;
    }

    weeksOut.push({ cells });

    // The label names the month of the column's first *rendered* day, not of
    // its Sunday. Those are the same day in every column but the first, where
    // the Sunday is one of the leading null slots and so lies outside the range
    // entirely: with `today` the Thursday 2025-01-02, the range opens on
    // 2024-01-04 but column 0's Sunday is 2023-12-31, and the label read "Dec"
    // above a column whose only visible days were in January. Across 400
    // consecutive `today` values that mislabels
    // the first column on 41 of them — every date that is not a Sunday and
    // whose column 0 straddles a month end. Reading the label off a cell we
    // actually drew makes it impossible to name a month with nothing under it.
    // No month can be skipped either way: consecutive columns' first rendered
    // days are at most seven apart and a month is at least 28 days long.
    const labelMonth =
      firstVisibleMs === null ? null : new Date(firstVisibleMs).getUTCMonth();
    if (labelMonth !== null && labelMonth !== labelledMonth) {
      monthLabels.push({ weekIndex: week, label: MONTH_NAMES[labelMonth] });
      labelledMonth = labelMonth;
    }
  }

  return { weeks: weeksOut, totalInRange, maxCount, monthLabels, rangeDays: range };
}
