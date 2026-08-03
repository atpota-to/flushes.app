import { FLUSH_EMOJIS } from './flush-emoji';
import type { ProfileStats } from './types/stats';

/**
 * Derives a flusher's badges from their profile stats.
 *
 * Nothing here is stored. There is no achievements table, no unlock event, no
 * write path — a badge is a pure function of the numbers `/api/flushes/
 * profile-stats` already returns, recomputed on every render. That is what
 * makes the list below editable: adding a badge, retiring one, or moving a
 * threshold is a change to this file and nothing else, with no backfill and no
 * migration. It also means a badge can never disagree with the stats it is
 * drawn from, which a stored unlock eventually would.
 *
 * ## Hours and weekdays are UTC
 *
 * `hourHistogram` and `weekdayHistogram` are bucketed by Postgres at UTC, and
 * they cannot be shifted here: converting them to any other zone needs the
 * individual timestamps, which the histograms have already thrown away. Nor
 * would the viewer's zone be the right one to shift to — these are the
 * *author's* flushes, and we do not know where the author is. So the badges
 * that talk about times of day say "UTC" in their description. Early Bird
 * genuinely means 05:00–08:00 UTC, and a reader who is told that can do the
 * arithmetic themselves; a reader who is not told will simply be confused
 * about why they have not unlocked it.
 */

/** One badge, unlocked or not. `progress` is what draws the bar on a locked
 *  badge, `detail` is what it says underneath. */
export interface Achievement {
  id: string;
  name: string;
  description: string;
  emoji: string;
  /** 0..1 */
  progress: number;
  unlocked: boolean;
  /** Human-readable progress, e.g. "62 / 100 flushes". */
  detail: string;
}

const MS_PER_DAY = 86_400_000;

/** How long "flushing for over a year" is, in days. */
const VETERAN_DAYS = 365;

/** The identity, emoji and copy of a badge — everything that does not depend
 *  on how far along the user is. */
interface Definition {
  id: string;
  name: string;
  description: string;
  emoji: string;
}

/** Singular and plural of the thing being counted, so "1 / 3 days" does not
 *  come out as "1 days" and "9 / 15 emoji" does not come out as "emojis". */
interface Unit {
  one: string;
  many: string;
}

const FLUSHES: Unit = { one: 'flush', many: 'flushes' };
const DAYS: Unit = { one: 'day', many: 'days' };
const EMOJI: Unit = { one: 'emoji', many: 'emoji' };
const BUDDIES: Unit = { one: 'buddy', many: 'buddies' };

/** Everything that reaches this module has been through JSON and, before
 *  that, through a table of records other people wrote. A negative or NaN
 *  count is not expected, but it must not be allowed to produce a NaN progress
 *  bar or a negative width. */
function nonNegative(n: number): number {
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function clamp01(n: number): number {
  if (!Number.isFinite(n)) return 0;
  if (n <= 0) return 0;
  if (n >= 1) return 1;
  return n;
}

/** Read one histogram bucket. Written as a lookup with a guard rather than
 *  `histogram[i]` because the array arrives over the wire: TypeScript types it
 *  as `number[]`, but a short array yields `undefined` at runtime and the
 *  arithmetic downstream would quietly become NaN. */
function bucket(histogram: number[], index: number): number {
  return nonNegative(histogram[index]);
}

/** Inclusive sum over a bucket range. */
function sumBuckets(histogram: number[], from: number, to: number): number {
  let sum = 0;
  for (let i = from; i <= to; i += 1) sum += bucket(histogram, i);
  return sum;
}

/** Pinned to en-US for the same reason the milestone labels are: this string
 *  is rendered during SSR and again during hydration, and a host-locale
 *  `toLocaleString()` can differ between the two. */
function fmt(n: number): string {
  return Math.round(n).toLocaleString('en-US');
}

function pluralise(n: number, unit: Unit): string {
  return n === 1 ? unit.one : unit.many;
}

/**
 * Build a badge from "how far along" and "how far is far enough".
 *
 * `unlocked` is decided on the raw comparison rather than on `progress >= 1`,
 * so a badge cannot be awarded by a rounding artefact — and `progress` is
 * clamped afterwards, so an over-achiever gets a full bar rather than a bar
 * that overflows its track. The zero-target branch cannot be reached by any
 * definition below, but the guard is cheap and a division by zero here would
 * put `Infinity` into a CSS width.
 */
function threshold(
  def: Definition,
  value: number,
  target: number,
  unit: Unit,
): Achievement {
  const reached = nonNegative(value);
  const unlocked = target > 0 ? reached >= target : true;
  const progress = target > 0 ? clamp01(reached / target) : 1;

  // Once unlocked the ratio stops being interesting — "1,247 flushes" says
  // more than "1,247 / 100 flushes". Until then the ratio is the whole point.
  const detail = unlocked
    ? `${fmt(reached)} ${pluralise(reached, unit)}`
    : `${fmt(reached)} / ${fmt(target)} ${pluralise(target, unit)}`;

  return { ...def, progress, unlocked, detail };
}

/** Whole days between an ISO timestamp and `now`, floored, never negative.
 *  A future or unparseable timestamp counts as zero elapsed — this dataset is
 *  known to contain absurd `created_at` values. */
function daysSince(iso: string | null, now: Date): number {
  if (!iso) return 0;
  const started = Date.parse(iso);
  if (!Number.isFinite(started)) return 0;
  const elapsed = now.getTime() - started;
  if (!Number.isFinite(elapsed) || elapsed <= 0) return 0;
  return Math.floor(elapsed / MS_PER_DAY);
}

/** Arrays are re-guarded because the RPC hands back jsonb: a key the SQL did
 *  not emit is `undefined` at runtime whatever the type says. */
function asArray<T>(value: T[] | undefined | null): T[] {
  return Array.isArray(value) ? value : [];
}

/**
 * The fifteen badges, in display order.
 *
 * `now` is a parameter with a default so the one time-relative badge
 * (Veteran) can be tested against a fixed clock. Pass nothing and it behaves
 * as the signature in the spec describes.
 */
export function computeAchievements(
  stats: ProfileStats,
  now: Date = new Date(),
): Achievement[] {
  const total = nonNegative(stats.totalCount);
  const longestStreak = nonNegative(stats.longestStreak);
  const hours = asArray(stats.hourHistogram);
  const weekdays = asArray(stats.weekdayHistogram);

  // Distinct *values*, not rows. `get_flusher_profile_stats` groups by emoji,
  // so today one row is one emoji and the two counts agree — but this module
  // re-guards every array and every number it is handed precisely because the
  // RPC returns jsonb and nothing enforces its shape at runtime, and counting
  // rows was the one place that trust was still extended. Fifteen rows all
  // carrying 🚽 unlocked "Use 15 different emoji" with the detail "15 emoji".
  // A zero-count row is dropped for the same reason: it is not an emoji this
  // person has used.
  const distinctEmoji = new Set(
    asArray(stats.emojiStats)
      .filter((e) => typeof e?.emoji === 'string' && e.emoji !== '' && nonNegative(e?.count) > 0)
      .map((e) => e.emoji),
  ).size;

  const buddyCount = asArray(stats.buddies).length;

  const earlyMorning = sumBuckets(hours, 5, 7); // 05:00–07:59 UTC
  const smallHours = sumBuckets(hours, 0, 3); // 00:00–03:59 UTC
  const weekendFlushes = bucket(weekdays, 0) + bucket(weekdays, 6);

  /**
   * Company Time is an estimate, not a count, and cannot be anything else with
   * the data we have.
   *
   * "A weekday, between 09:00 and 17:00" is a question about the *joint*
   * distribution of weekday and hour, and what we hold is two independent
   * one-dimensional histograms. They record that this person flushed 40 times
   * during business hours and that 70% of their flushes fall on weekdays, but
   * not one thing about which of those 40 were the weekday ones. A 9am
   * Saturday flush and a 9pm Tuesday flush are indistinguishable from a 9am
   * Tuesday flush once the timestamps have been summed away.
   *
   * So we assume the two are independent and multiply: business-hour flushes
   * times the share of all flushes that land Mon–Fri. (The product is
   * symmetric — weekday flushes times the business-hour share gives the same
   * number — which is a decent sign that neither histogram is being privileged
   * over the other.) In practice the assumption under-counts, because the
   * behaviour it models is precisely the correlated one: someone who flushes
   * at work does it during weekday business hours, not at 10am on a Sunday.
   *
   * An exact answer needs a different query — `group by extract(dow ...),
   * extract(hour ...)`, i.e. a 7×24 matrix rather than a 7-vector and a
   * 24-vector — and that is a change to `get_flusher_profile_stats` and to the
   * `ProfileStats` shape, not something this module can recover. Until then
   * this badge unlocks approximately, and the estimate is rounded to a whole
   * flush so the detail line does not display a fraction of one.
   */
  const businessHourFlushes = sumBuckets(hours, 9, 16); // 09:00–16:59 UTC
  const weekdayFlushes = sumBuckets(weekdays, 1, 5);
  const allWeekdayBuckets = sumBuckets(weekdays, 0, 6);
  const companyTime =
    allWeekdayBuckets > 0
      ? Math.round(businessHourFlushes * (weekdayFlushes / allWeekdayBuckets))
      : 0;

  const tenure = daysSince(stats.firstFlushAt, now);

  return [
    threshold(
      {
        id: 'first-flush',
        name: 'First Flush',
        description: 'Post your first flush',
        emoji: '🚽',
      },
      total,
      1,
      FLUSHES,
    ),
    threshold(
      {
        id: 'century',
        name: 'Century Club',
        description: '100 flushes',
        emoji: '💯',
      },
      total,
      100,
      FLUSHES,
    ),
    threshold(
      {
        id: 'five-hundred',
        name: 'Regular',
        description: '500 flushes',
        emoji: '🏆',
      },
      total,
      500,
      FLUSHES,
    ),
    threshold(
      {
        id: 'thousand',
        name: 'Porcelain Legend',
        description: '1,000 flushes',
        emoji: '👑',
      },
      total,
      1000,
      FLUSHES,
    ),
    threshold(
      {
        id: 'streak-3',
        name: 'On a Roll',
        description: '3-day streak',
        emoji: '🧻',
      },
      longestStreak,
      3,
      DAYS,
    ),
    threshold(
      {
        id: 'streak-7',
        name: 'Week Long',
        description: '7-day streak',
        emoji: '📅',
      },
      longestStreak,
      7,
      DAYS,
    ),
    threshold(
      {
        id: 'streak-30',
        name: 'Iron Constitution',
        description: '30-day streak',
        emoji: '🛡️',
      },
      longestStreak,
      30,
      DAYS,
    ),
    threshold(
      {
        id: 'early-bird',
        name: 'Early Bird',
        description: '10 flushes between 5am and 8am UTC',
        emoji: '🌅',
      },
      earlyMorning,
      10,
      FLUSHES,
    ),
    threshold(
      {
        id: 'night-owl',
        name: 'Night Owl',
        description: '10 flushes between midnight and 4am UTC',
        emoji: '🦉',
      },
      smallHours,
      10,
      FLUSHES,
    ),
    threshold(
      {
        id: 'emoji-collector',
        name: 'Emoji Collector',
        description: 'Use 15 different emoji',
        emoji: '🎨',
      },
      distinctEmoji,
      15,
      EMOJI,
    ),
    threshold(
      {
        id: 'completionist',
        name: 'Completionist',
        // Interpolated rather than hardcoded as "28": the palette is a single
        // source of truth that has been widened before, and a description that
        // disagreed with the target would be the first thing to go stale.
        description: `Use all ${FLUSH_EMOJIS.length} emoji`,
        emoji: '🌈',
      },
      distinctEmoji,
      FLUSH_EMOJIS.length,
      EMOJI,
    ),
    threshold(
      {
        id: 'weekend-warrior',
        name: 'Weekend Warrior',
        description: '25 weekend flushes',
        emoji: '🎉',
      },
      weekendFlushes,
      25,
      FLUSHES,
    ),
    threshold(
      {
        id: 'company-time',
        name: 'Company Time',
        description: '25 flushes on a weekday between 9am and 5pm UTC',
        emoji: '💼',
      },
      companyTime,
      25,
      FLUSHES,
    ),
    threshold(
      {
        id: 'social',
        name: 'Social Flusher',
        description: 'Flush within 5 minutes of 5 different people, twice each',
        emoji: '🤝',
      },
      buddyCount,
      5,
      BUDDIES,
    ),
    threshold(
      {
        id: 'veteran',
        name: 'Veteran',
        description: 'Flushing for over a year',
        emoji: '🗿',
      },
      tenure,
      VETERAN_DAYS,
      DAYS,
    ),
  ];
}
