/**
 * The bar chart under "Flushing Statistics" on a profile: a window of time,
 * split into equal buckets, one bar per bucket.
 *
 * ## Why the bucket size is not fixed
 *
 * The chart used to be months, always, from the account's first flush to the
 * current month. That reads well after a year and falls apart on a new
 * account: someone who signed up this morning has exactly one month in the
 * window, the bar takes the full width of the card, and a chart with one bar
 * in it is not a chart — it is a rectangle. It also says nothing, since a
 * single bar is always 100% of the maximum.
 *
 * So the window comes first and the bucket size is chosen to fill it:
 *
 *   span ≤ 35 days    days,   at least 30 of them   (30-35 bars)
 *   span ≤ 182 days   weeks,  at least 10 of them   (10-27 bars)
 *   otherwise         months, at most  24 of them   (7-24 bars)
 *
 * `MIN_WINDOW_DAYS` is the floor the whole thing rests on: however little
 * history an account has — one flush, this morning — the chart still draws the
 * last thirty days rather than collapsing to the extent of the data. The
 * thresholds then hand over between the three scales at spans where the next
 * scale up still has enough buckets to look like a distribution, which is why
 * no branch can produce fewer than seven bars.
 *
 * ## Everything here is local time
 *
 * Deliberately, and unlike `contribution-graph.ts` — read the note at the top
 * of that file before assuming the two should match. The counts it lays out
 * arrive as UTC calendar dates from Postgres, so it must read them back in
 * UTC; this chart is built in the browser from record timestamps, next to a
 * "most active hour" and a streak that are both worked out in the reader's own
 * timezone. A flush made at 11pm belongs to the day the person making it
 * thought it was.
 *
 * Day and month steps go through the `Date` constructor rather than through
 * millisecond addition for the same reason: `+ 86_400_000` is not a day across
 * a DST boundary, and an hour of drift is enough to put a late-evening flush in
 * the wrong bucket twice a year.
 *
 * `today` is a parameter so this is a pure mapping from (dates, today) to a
 * chart, and a test can assert the shape of a window that ends on a Wednesday
 * in March without waiting for one. Nothing here calls `new Date()` with no
 * arguments, and nothing should start to.
 */

/** Which unit of time one bar covers. */
export type ChartGranularity = 'day' | 'week' | 'month';

export interface ActivityBucket {
  /**
   * The bucket's identity and its first day: `YYYY-MM` for a month, otherwise
   * `YYYY-MM-DD` — the day itself, or the Sunday a week opens on.
   */
  key: string;
  /**
   * The bucket's last day, `YYYY-MM-DD`, clamped to today: the final bucket is
   * usually only part-way through, and a label that named the Saturday a week
   * ends on would be a date in the future printed under a total that stops at
   * this morning.
   */
  endKey: string;
  count: number;
}

export interface ActivityChart {
  granularity: ChartGranularity;
  /** Contiguous and zero-filled, oldest first. Empty only if `today` is invalid. */
  buckets: ActivityBucket[];
  /** Flushes that landed inside the window; anything older or later is dropped. */
  total: number;
  /** The busiest bucket, i.e. what the tallest bar is worth. 0 when the window is empty. */
  max: number;
}

/**
 * The shortest window the chart will draw, in days.
 *
 * A month, near enough, and the reason the one-bar chart cannot come back: a
 * brand-new account gets thirty daily buckets with a flush or two in them,
 * which is a sparse chart but an honest one, rather than a single bar that
 * fills the card and reports nothing.
 */
export const MIN_WINDOW_DAYS = 30;

/**
 * Longest span still drawn a day at a time.
 *
 * Five weeks. Past this the daily bars get thin enough on a phone that the
 * shape is carried by the gaps, and a week is the next honest unit — the app's
 * own rhythm is weekly (the contribution grid is columns of weeks), so
 * aggregating there loses less than aggregating to some arbitrary 3-day bin.
 */
export const DAY_VIEW_MAX_SPAN_DAYS = 35;

/** Longest span still drawn a week at a time: about six months, i.e. 26 weeks. */
export const WEEK_VIEW_MAX_SPAN_DAYS = 182;

/**
 * Floor on the weekly window, in weeks.
 *
 * The handover at 35 days is 5 weeks, and five bars is the same complaint as
 * one bar in a quieter voice. Ten weeks is the shortest window that still
 * looks like a distribution when only two of the bars are filled.
 */
export const MIN_WEEK_BUCKETS = 10;

/**
 * Ceiling on the monthly window, in months.
 *
 * The window is derived from the data — first month with a flush through the
 * current month — and a single record with a bogus `createdAt` in 1970 would
 * otherwise stretch it to hundreds of hairline bars.
 */
export const MAX_MONTH_BUCKETS = 24;

const MS_PER_DAY = 86_400_000;

/** `YYYY-MM` for a date, the key both the chart and the month tally use. */
export const monthKey = (date: Date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;

/** `YYYY-MM-DD` for a date. */
export const dayKey = (date: Date) =>
  `${monthKey(date)}-${String(date.getDate()).padStart(2, '0')}`;

/** Local midnight, which is where every window edge below sits. */
const startOfDay = (date: Date) =>
  new Date(date.getFullYear(), date.getMonth(), date.getDate());

/** Whole days added to a local midnight; DST-safe, unlike adding milliseconds. */
const addDays = (date: Date, days: number) =>
  new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);

/** The Sunday of a date's week, matching the contribution grid's columns. */
const startOfWeek = (date: Date) => addDays(date, -date.getDay());

const startOfMonth = (date: Date) =>
  new Date(date.getFullYear(), date.getMonth(), 1);

const addMonths = (date: Date, months: number) =>
  new Date(date.getFullYear(), date.getMonth() + months, 1);

/**
 * Whole days from `from` to `to`, both local midnights.
 *
 * Rounded because the two are not an exact multiple of a day apart across a
 * DST change — the difference comes out an hour short or an hour long, and
 * truncating would lose a day from the window twice a year.
 */
const daysBetween = (from: Date, to: Date) =>
  Math.round((to.getTime() - from.getTime()) / MS_PER_DAY);

/** The bucket a date belongs to, as the key the window was zero-filled with. */
const bucketKey = (date: Date, granularity: ChartGranularity) => {
  if (granularity === 'month') return monthKey(date);
  if (granularity === 'week') return dayKey(startOfWeek(startOfDay(date)));
  return dayKey(date);
};

/**
 * Lays the chart out: choose the bucket size from how much history there is,
 * zero-fill the window, then count into it.
 *
 * Dates outside the window are dropped rather than piled onto the end bars —
 * both the old flushes past a 24-month ceiling and anything dated in the
 * future, which is a corrupt `createdAt` rather than a prediction. `total` is
 * therefore the total *of the window*, not of the account, and callers that
 * print a lifetime figure must not take it from here.
 */
export function buildActivityChart(dates: Date[], today: Date): ActivityChart {
  const empty: ActivityChart = { granularity: 'day', buckets: [], total: 0, max: 0 };
  if (Number.isNaN(today.getTime())) return empty;

  const valid = dates.filter((date) => !Number.isNaN(date.getTime()));
  const lastDay = startOfDay(today);

  // Span from the first flush to today, in days, and never less than a single
  // day — an account whose only record is dated in the future would otherwise
  // come out negative and take the window with it.
  const firstDay = valid.reduce(
    (earliest, date) => (date < earliest ? date : earliest),
    valid[0] ?? today,
  );
  const spanDays = Math.max(1, daysBetween(startOfDay(firstDay), lastDay) + 1);

  if (spanDays <= DAY_VIEW_MAX_SPAN_DAYS) {
    const count = Math.max(MIN_WINDOW_DAYS, spanDays);
    return fill(
      'day',
      Array.from({ length: count }, (_, index) => addDays(lastDay, index - count + 1)),
      (start) => start,
      valid,
      lastDay,
    );
  }

  if (spanDays <= WEEK_VIEW_MAX_SPAN_DAYS) {
    const lastWeek = startOfWeek(lastDay);
    const firstWeek = startOfWeek(startOfDay(firstDay));
    const count = Math.max(
      MIN_WEEK_BUCKETS,
      Math.round(daysBetween(firstWeek, lastWeek) / 7) + 1,
    );
    return fill(
      'week',
      Array.from({ length: count }, (_, index) => addDays(lastWeek, (index - count + 1) * 7)),
      (start) => addDays(start, 6),
      valid,
      lastDay,
    );
  }

  const lastMonth = startOfMonth(lastDay);
  const firstMonth = startOfMonth(startOfDay(firstDay));
  const count = Math.min(
    MAX_MONTH_BUCKETS,
    (lastMonth.getFullYear() - firstMonth.getFullYear()) * 12 +
      (lastMonth.getMonth() - firstMonth.getMonth()) +
      1,
  );
  return fill(
    'month',
    Array.from({ length: count }, (_, index) => addMonths(lastMonth, index - count + 1)),
    (start) => addDays(addMonths(start, 1), -1),
    valid,
    lastDay,
  );
}

/**
 * Zero-fill a window of bucket starts, then count the dates into it.
 *
 * Shared by all three branches so the counting rule — a date lands in the
 * bucket its own key names, or nowhere — is written once. `lastDayOf` is what
 * makes the granularities differ: the same day, the following Saturday, or the
 * end of the month.
 */
function fill(
  granularity: ChartGranularity,
  starts: Date[],
  lastDayOf: (start: Date) => Date,
  dates: Date[],
  today: Date,
): ActivityChart {
  const buckets = starts.map((start): ActivityBucket => {
    const end = lastDayOf(start);
    return {
      key: granularity === 'month' ? monthKey(start) : dayKey(start),
      endKey: dayKey(end > today ? today : end),
      count: 0,
    };
  });

  const byKey = new Map(buckets.map((bucket) => [bucket.key, bucket]));
  let total = 0;
  for (const date of dates) {
    const bucket = byKey.get(bucketKey(date, granularity));
    if (!bucket) continue;
    bucket.count += 1;
    total += 1;
  }

  const max = buckets.reduce((highest, bucket) => Math.max(highest, bucket.count), 0);
  return { granularity, buckets, total, max };
}
