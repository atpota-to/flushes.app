import { FLUSH_EMOJIS } from './flush-emoji';
import type { DayCount, ProfileStats } from './types/stats';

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
 *
 * ## Thresholds are fixed numbers, not fractions of anything
 *
 * With one deliberate exception (Completionist, which is the whole palette by
 * definition) every target below is a literal. A target derived from live data
 * — half the palette, the top flusher's count — moves under people, and a badge
 * that moves can be *revoked*: widening the emoji set would silently re-lock a
 * tile somebody had already earned. Completionist accepts that trade because
 * "all of them" is the entire point of it. Nothing else should.
 *
 * The top tiers are calibrated against the real distribution rather than
 * guessed: as of writing, 257 accounts have flushed, the median has 1 flush,
 * the 95th percentile has 17 and the leader has ~1,050. Sewer Dragon at 2,500
 * is therefore genuinely aspirational and nobody holds it, which is what a top
 * tier is for; a tier at 10,000 would be an order of magnitude past the record
 * and would read as decoration rather than as a goal.
 */

/**
 * Which of the two lists a badge belongs to.
 *
 * `achievement` is the completable set, and completable means something
 * specific here: a determined person gets there by flushing, the progress only
 * ever goes up, and nothing but their own persistence stands in the way. Every
 * count, every streak, every tier and the whole tenure ladder is one of these.
 * Slow is fine — Sewer Dragon at 2,500 is years away from anybody today, and it
 * is still a goal, because the bar does not move and nothing can take it back.
 *
 * `flair` is everything a person cannot simply go and earn. Three kinds end up
 * here, and the first is the reason the split exists at all:
 *
 *   1. Badges that exclude each other. One True Emoji wants 90% of your flushes
 *      on one glyph and Fickle wants no glyph above 20%; the two cannot both be
 *      true of one person, ever. While they sat in the same list as the rest,
 *      "50 of 50 unlocked" was a target no account could reach — the counter
 *      was promising something arithmetic forbids.
 *   2. Badges that depend on other people. The buddy ladder is unlocked by
 *      strangers happening to flush within five minutes of you, twice each.
 *      Somebody can want Networked very much and do nothing whatsoever about
 *      it.
 *   3. Badges gated on a date, or on behaviour the app otherwise discourages.
 *      February 29th comes round every fourth year. The Comeback is awarded for
 *      a month away, which is the opposite of what every streak badge asks for.
 *
 * None of that makes them worse — a badge you cannot grind for is the more
 * interesting thing to hold. It makes them a different kind of thing, which is
 * why they are counted separately rather than dropped, and why the intended
 * home for them is decoration the profile can wear rather than a checklist.
 */
export type AchievementCategory = 'achievement' | 'flair';

/** One badge, unlocked or not. `progress` is what draws the bar on a locked
 *  badge, `detail` is what it says underneath. */
export interface Achievement {
  id: string;
  name: string;
  description: string;
  emoji: string;
  category: AchievementCategory;
  /** 0..1 */
  progress: number;
  unlocked: boolean;
  /** Human-readable progress, e.g. "62 / 100 flushes". */
  detail: string;
}

const MS_PER_DAY = 86_400_000;

/** The tenure ladder, in days since the first flush. */
const SETTLED_DAYS = 30;
const SEASONED_DAYS = 100;
const OLD_FAITHFUL_DAYS = 365;
const LANDMARK_DAYS = 730;

/** How long a silence has to be before returning from it is a comeback. */
const COMEBACK_GAP_DAYS = 30;

/**
 * How many flushes it takes before "you always use the same emoji" is a claim
 * about a person rather than about a small sample.
 *
 * Without a floor, One True Emoji unlocks for everybody who has ever posted a
 * single flush — one flush is trivially 100% one emoji — and Fickle unlocks for
 * nobody, which is the worst of both. Fifty is above the 95th percentile of
 * flush counts, so both badges stay rare and both mean what they say.
 */
const EMOJI_CHARACTER_MINIMUM = 50;

/** Share of a person's flushes one emoji must carry to be their One True one. */
const DEVOTION_SHARE = 0.9;

/** Share no single emoji may exceed for somebody to count as Fickle. */
const FICKLE_SHARE = 0.2;

/** The flags in the palette that are pride flags. `🏳️` is in the same group but
 *  is a white flag — it is not one of these, and a badge that counted it would
 *  be awarding Pride for surrender. */
const PRIDE_EMOJI = ['🏳️‍🌈', '🏳️‍⚧️', '⚧️'];

/** The two that say which kind of visit it was. */
const NUMBER_EMOJI = ['1️⃣', '2️⃣'];

/** The identity, emoji and copy of a badge — everything that does not depend
 *  on how far along the user is. */
interface Definition {
  id: string;
  name: string;
  description: string;
  emoji: string;
  /** Omitted means `achievement`. Only the handful that cannot be earned by
   *  effort say otherwise, so the exceptions are the things that stand out in
   *  the list below rather than a label repeated fifty times. */
  category?: AchievementCategory;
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
const HOURS: Unit = { one: 'hour', many: 'hours' };
const WEEKDAYS: Unit = { one: 'weekday', many: 'weekdays' };
const SYNCS: Unit = { one: 'sync', many: 'syncs' };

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

/**
 * How many of the first `count` buckets have anything in them.
 *
 * This is the "have you ever" question rather than the "how often" one, and it
 * is what separates Round the Clock from Night Owl: one asks whether every hour
 * of the day has been visited at least once, the other how heavily one stretch
 * of it has been. A short array simply contributes fewer covered buckets, which
 * is the honest reading — an hour we hold no data for is not an hour we can say
 * somebody flushed in.
 */
function coveredBuckets(histogram: number[], count: number): number {
  let covered = 0;
  for (let i = 0; i < count; i += 1) if (bucket(histogram, i) > 0) covered += 1;
  return covered;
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

  return { ...def, category: def.category ?? 'achievement', progress, unlocked, detail };
}

/**
 * A badge with no middle: you have flushed on a leap day or you have not.
 *
 * `progress` is 0 or 1 rather than something invented, so the bar the grid
 * draws on a locked one is empty — which is the truth. A fabricated "you're 40%
 * of the way to February 29th" would be worse than an empty track. `detail` is
 * supplied by the caller for both states because these badges have no count to
 * fall back on, and the grid hands the locked one to screen readers as the
 * progress bar's `aria-valuetext`.
 */
function binary(def: Definition, done: boolean, detail: string): Achievement {
  return {
    ...def,
    category: def.category ?? 'achievement',
    progress: done ? 1 : 0,
    unlocked: done,
    detail,
  };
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

/** The days that actually carry a flush. `DayCount.date` is documented as
 *  YYYY-MM-DD with zero days omitted, but both halves of that are re-checked
 *  here for the usual reason: it arrives as jsonb. */
function realDays(days: DayCount[]): DayCount[] {
  return days.filter(
    (day) =>
      typeof day?.date === 'string' &&
      day.date.length >= 10 &&
      nonNegative(day?.count) > 0,
  );
}

/** Midnight UTC of a YYYY-MM-DD, or null if it does not parse. */
function dayStart(date: string): number | null {
  const parsed = Date.parse(`${date.slice(0, 10)}T00:00:00Z`);
  return Number.isFinite(parsed) ? parsed : null;
}

/** The most flushes on any one day. */
function busiestDay(days: DayCount[]): number {
  let most = 0;
  for (const day of days) {
    const count = nonNegative(day.count);
    if (count > most) most = count;
  }
  return most;
}

/**
 * The longest silence between two flushing days, in days.
 *
 * `days` is documented as ascending with zero-count days omitted, so the space
 * between two adjacent entries *is* the silence — no scan for missing dates is
 * needed, just the difference minus the day at each end. Both endpoints carry a
 * flush by construction, which is what makes this the right measure for a
 * comeback: it can only describe a gap somebody came back from, never a lapse
 * that is still running. (Somebody who left and never returned has their
 * silence sitting after the last entry, where this does not look.)
 *
 * The ascending order is not trusted: a pair that arrives out of order is
 * skipped rather than counted as a negative gap.
 */
function longestGap(days: DayCount[]): number {
  let longest = 0;
  let previous: number | null = null;

  for (const day of days) {
    const start = dayStart(day.date);
    if (start === null) continue;
    if (previous !== null && start > previous) {
      const gap = Math.round((start - previous) / MS_PER_DAY) - 1;
      if (gap > longest) longest = gap;
    }
    if (previous === null || start > previous) previous = start;
  }

  return longest;
}

/** Whether any flushing day falls on a given MM-DD. */
function flushedOn(days: DayCount[], monthDay: string): boolean {
  return days.some((day) => day.date.slice(5, 10) === monthDay);
}

/** The emoji rows worth counting: a real glyph with a real count behind it. */
function realEmojiStats(stats: ProfileStats): { emoji: string; count: number }[] {
  return asArray(stats.emojiStats).filter(
    (e) => typeof e?.emoji === 'string' && e.emoji !== '' && nonNegative(e?.count) > 0,
  );
}

/** Whether any of `wanted` appears in the emoji somebody has used. */
function usedAny(used: Set<string>, wanted: string[]): number {
  return wanted.filter((emoji) => used.has(emoji)).length;
}

/**
 * The fifty badges, in display order.
 *
 * Ordered by track and then by tier within it — every flush-count badge
 * together, ascending, then every streak badge, and so on. The grid partitions
 * this into unlocked and locked but preserves source order inside each group,
 * so the ladder somebody is climbing reads in order on both sides of the split.
 *
 * `now` is a parameter with a default so the time-relative badges (the tenure
 * ladder) can be tested against a fixed clock. Pass nothing and it behaves as
 * the signature in the spec describes.
 */
export function computeAchievements(
  stats: ProfileStats,
  now: Date = new Date(),
): Achievement[] {
  const total = nonNegative(stats.totalCount);
  const longestStreak = nonNegative(stats.longestStreak);
  const hours = asArray(stats.hourHistogram);
  const weekdays = asArray(stats.weekdayHistogram);
  const days = realDays(asArray(stats.days));

  // Distinct *values*, not rows. `get_flusher_profile_stats` groups by emoji,
  // so today one row is one emoji and the two counts agree — but this module
  // re-guards every array and every number it is handed precisely because the
  // RPC returns jsonb and nothing enforces its shape at runtime, and counting
  // rows was the one place that trust was still extended. Fifteen rows all
  // carrying 🚽 unlocked "Use 15 different emoji" with the detail "15 emoji".
  // A zero-count row is dropped for the same reason: it is not an emoji this
  // person has used.
  const emojiStats = realEmojiStats(stats);
  const usedEmoji = new Set(emojiStats.map((e) => e.emoji));
  const distinctEmoji = usedEmoji.size;

  /**
   * The emoji tallies are their own denominator, deliberately.
   *
   * `totalCount` counts flushes; this counts flushes whose emoji survived the
   * allowlist filter in the profile-stats route, which is a smaller number for
   * anyone holding a record written with an emoji we never offered. Dividing a
   * filtered numerator by an unfiltered total would under-report every share
   * and would make "does one emoji carry 90% of your flushes" answerable "no"
   * for reasons that have nothing to do with the person's emoji habits.
   */
  const emojiTotal = emojiStats.reduce((sum, e) => sum + nonNegative(e.count), 0);
  const topEmojiCount = emojiStats.reduce((most, e) => Math.max(most, nonNegative(e.count)), 0);
  const topEmojiShare = emojiTotal > 0 ? topEmojiCount / emojiTotal : 0;
  const enoughForCharacter = emojiTotal >= EMOJI_CHARACTER_MINIMUM;
  const sharePercent = `${Math.round(topEmojiShare * 100)}%`;
  // Below the floor the share is not the blocker and saying "top emoji 100%" on
  // a locked tile would be actively misleading. Say what is actually missing.
  const characterDetail = enoughForCharacter
    ? `top emoji ${sharePercent}`
    : `${fmt(emojiTotal)} / ${fmt(EMOJI_CHARACTER_MINIMUM)} flushes`;

  const buddies = asArray(stats.buddies);
  const buddyCount = buddies.length;
  const closestBuddy = buddies.reduce((most, b) => Math.max(most, nonNegative(b?.syncCount)), 0);

  const activeDays = days.length;
  const bestDay = busiestDay(days);
  const biggestGap = longestGap(days);

  const earlyMorning = sumBuckets(hours, 5, 7); // 05:00–07:59 UTC
  const smallHours = sumBuckets(hours, 0, 3); // 00:00–03:59 UTC
  const weekendFlushes = bucket(weekdays, 0) + bucket(weekdays, 6);
  const hoursCovered = coveredBuckets(hours, 24);
  const weekdaysCovered = coveredBuckets(weekdays, 7);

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
    // ---- How many, all time ----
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
        id: 'ten',
        name: 'Getting Started',
        description: '10 flushes',
        emoji: '🌱',
      },
      total,
      10,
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
        id: 'two-fifty',
        name: 'Frequent Flusher',
        description: '250 flushes',
        emoji: '✈️',
      },
      total,
      250,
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
        id: 'twenty-five-hundred',
        name: 'Sewer Dragon',
        description: '2,500 flushes',
        emoji: '🐉',
      },
      total,
      2500,
      FLUSHES,
    ),

    // ---- How many days, which is a different question ----
    // Streaks reward consecutive days and reset on a single miss. These reward
    // turning up at all, so a year of flushing every other day is worth
    // something here even though it is worth one day of streak.
    threshold(
      {
        id: 'days-50',
        name: 'Clocked In',
        description: 'Flush on 50 separate days',
        emoji: '📊',
      },
      activeDays,
      50,
      DAYS,
    ),
    threshold(
      {
        id: 'days-100',
        name: 'Hundred Days',
        description: 'Flush on 100 separate days',
        emoji: '📈',
      },
      activeDays,
      100,
      DAYS,
    ),
    threshold(
      {
        id: 'days-365',
        name: 'The Daily Grind',
        description: 'Flush on 365 separate days',
        emoji: '⚙️',
      },
      activeDays,
      365,
      DAYS,
    ),

    // ---- Streaks ----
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
        id: 'streak-14',
        name: 'Fortnight',
        description: '14-day streak',
        emoji: '🌗',
      },
      longestStreak,
      14,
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
        id: 'streak-100',
        name: 'Century Streak',
        description: '100-day streak',
        emoji: '🔥',
      },
      longestStreak,
      100,
      DAYS,
    ),
    threshold(
      {
        id: 'streak-365',
        name: 'Perfect Year',
        description: '365-day streak',
        emoji: '🗓️',
      },
      longestStreak,
      365,
      DAYS,
    ),

    // ---- One day at a time ----
    threshold(
      {
        id: 'busy-day-5',
        name: 'Rough Day',
        description: '5 flushes in a single day',
        emoji: '😵‍💫',
      },
      bestDay,
      5,
      FLUSHES,
    ),
    threshold(
      {
        id: 'busy-day-10',
        name: 'Blowout',
        description: '10 flushes in a single day',
        emoji: '💥',
      },
      bestDay,
      10,
      FLUSHES,
    ),

    // ---- Times of day ----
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
        id: 'early-bird-50',
        name: 'Sunrise Regular',
        description: '50 flushes between 5am and 8am UTC',
        emoji: '☀️',
      },
      earlyMorning,
      50,
      FLUSHES,
    ),
    threshold(
      {
        id: 'early-bird-100',
        name: 'First Light',
        description: '100 flushes between 5am and 8am UTC',
        emoji: '🌄',
      },
      earlyMorning,
      100,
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
        id: 'night-owl-50',
        name: 'Moonlighter',
        description: '50 flushes between midnight and 4am UTC',
        emoji: '🌙',
      },
      smallHours,
      50,
      FLUSHES,
    ),
    threshold(
      {
        id: 'night-owl-100',
        name: 'Small Hours',
        description: '100 flushes between midnight and 4am UTC',
        emoji: '🌌',
      },
      smallHours,
      100,
      FLUSHES,
    ),
    threshold(
      {
        id: 'round-the-clock',
        name: 'Round the Clock',
        description: 'Flush in all 24 hours of the day, UTC',
        emoji: '🕛',
      },
      hoursCovered,
      24,
      HOURS,
    ),
    threshold(
      {
        id: 'full-week',
        name: 'Full Week',
        description: 'Flush on all 7 days of the week, UTC',
        emoji: '📆',
      },
      weekdaysCovered,
      7,
      WEEKDAYS,
    ),

    // ---- The palette ----
    threshold(
      {
        id: 'emoji-5',
        name: 'Dabbler',
        description: 'Use 5 different emoji',
        emoji: '🎭',
      },
      distinctEmoji,
      5,
      EMOJI,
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
        id: 'emoji-30',
        name: 'Deep Cuts',
        // Named for the habit rather than for a fraction of the palette. "Half
        // the Palette" would have been a lie the moment the set grew past 60,
        // and re-deriving the target from `FLUSH_EMOJIS.length` to keep the
        // name true would make this the second badge that can be revoked.
        description: 'Use 30 different emoji',
        emoji: '🎪',
      },
      distinctEmoji,
      30,
      EMOJI,
    ),
    threshold(
      {
        id: 'completionist',
        name: 'Completionist',
        // Interpolated rather than hardcoded as "30": the palette is a single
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
        id: 'both-kinds',
        name: 'Both Kinds',
        description: 'Use both 1️⃣ and 2️⃣',
        emoji: '🔢',
      },
      usedAny(usedEmoji, NUMBER_EMOJI),
      NUMBER_EMOJI.length,
      EMOJI,
    ),
    binary(
      {
        id: 'pride',
        name: 'Pride',
        description: 'Fly a pride flag on a flush',
        emoji: '🏳️‍🌈',
      },
      usedAny(usedEmoji, PRIDE_EMOJI) > 0,
      usedAny(usedEmoji, PRIDE_EMOJI) > 0 ? 'Flag flown' : 'No flag yet',
    ),
    // These two are the pair that forced the split. 90% on one glyph and
    // nothing above 20% are opposite ends of the same measurement, so no
    // account can hold both and no account can hold every badge. They are a
    // description of how somebody flushes rather than a thing to go and do.
    binary(
      {
        id: 'one-true-emoji',
        name: 'One True Emoji',
        description: `One emoji on ${Math.round(DEVOTION_SHARE * 100)}% of your flushes`,
        emoji: '🎯',
        category: 'flair',
      },
      enoughForCharacter && topEmojiShare >= DEVOTION_SHARE,
      characterDetail,
    ),
    binary(
      {
        id: 'fickle',
        name: 'Fickle',
        description: `No emoji on more than ${Math.round(FICKLE_SHARE * 100)}% of your flushes`,
        emoji: '🌀',
        category: 'flair',
      },
      enoughForCharacter && topEmojiShare <= FICKLE_SHARE,
      characterDetail,
    ),

    // ---- When in the week ----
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
        id: 'weekend-100',
        name: 'Weekend Regular',
        description: '100 weekend flushes',
        emoji: '🏖️',
      },
      weekendFlushes,
      100,
      FLUSHES,
    ),
    threshold(
      {
        id: 'weekend-250',
        name: 'Long Weekend',
        description: '250 weekend flushes',
        emoji: '🏝️',
      },
      weekendFlushes,
      250,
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
        id: 'company-time-100',
        name: 'On the Clock',
        description: '100 flushes on a weekday between 9am and 5pm UTC',
        emoji: '🏢',
      },
      companyTime,
      100,
      FLUSHES,
    ),

    // ---- Other people ----
    // The whole ladder is flair, entry tier included. A buddy is somebody who
    // happened to flush within five minutes of you, twice — you can want one
    // and have no way to go and get one. Networked at 25 is the sharp end of
    // that: there are 257 accounts in the index and most have flushed once, so
    // the pool of people who could ever become a buddy is small and the badge
    // is a fact about the network rather than about the person holding it.
    threshold(
      {
        id: 'social',
        name: 'Social Flusher',
        description: 'Flush within 5 minutes of 5 different people, twice each',
        emoji: '🤝',
        category: 'flair',
      },
      buddyCount,
      5,
      BUDDIES,
    ),
    threshold(
      {
        id: 'social-10',
        name: 'Well Connected',
        description: 'Reach 10 flush buddies',
        emoji: '👯',
        category: 'flair',
      },
      buddyCount,
      10,
      BUDDIES,
    ),
    threshold(
      {
        id: 'social-25',
        name: 'Networked',
        description: 'Reach 25 flush buddies',
        emoji: '🌐',
        category: 'flair',
      },
      buddyCount,
      25,
      BUDDIES,
    ),
    threshold(
      {
        id: 'in-sync',
        name: 'In Sync',
        description: 'Sync with one person 10 times',
        emoji: '🫂',
        category: 'flair',
      },
      closestBuddy,
      10,
      SYNCS,
    ),

    // ---- Dates on the calendar ----
    // All three are flair, and each for its own reason. The two dates cannot be
    // worked towards — you were either flushing that day or you were not, and
    // February 29th offers the chance once every fourth year, so a badge that
    // sat in the completable list would be unreachable for up to 1,460 days at
    // a stretch through nobody's fault. The Comeback is stranger still: it is
    // the one badge awarded for *not* using the app, which puts it directly at
    // odds with the six streak badges above it. Worth having, not worth
    // telling somebody to go and get.
    binary(
      {
        id: 'resolution',
        name: 'Resolution',
        description: 'Flush on New Year’s Day, UTC',
        emoji: '🎆',
        category: 'flair',
      },
      flushedOn(days, '01-01'),
      flushedOn(days, '01-01') ? 'January 1st, done' : 'Not on a January 1st yet',
    ),
    binary(
      {
        id: 'leap-day',
        name: 'Leap Day',
        description: 'Flush on February 29th, UTC',
        emoji: '🐸',
        category: 'flair',
      },
      flushedOn(days, '02-29'),
      flushedOn(days, '02-29') ? 'February 29th, done' : 'Next one comes round rarely',
    ),
    binary(
      {
        id: 'comeback',
        name: 'The Comeback',
        description: `Return after ${COMEBACK_GAP_DAYS} days away`,
        emoji: '🔁',
        category: 'flair',
      },
      biggestGap >= COMEBACK_GAP_DAYS,
      biggestGap >= COMEBACK_GAP_DAYS
        ? `Back after ${fmt(biggestGap)} ${pluralise(biggestGap, DAYS)}`
        : `Longest gap: ${fmt(biggestGap)} ${pluralise(biggestGap, DAYS)}`,
    ),

    // ---- Time served ----
    threshold(
      {
        id: 'settled-in',
        name: 'Settled In',
        description: 'Flushing for a month',
        emoji: '🪑',
      },
      tenure,
      SETTLED_DAYS,
      DAYS,
    ),
    threshold(
      {
        id: 'seasoned',
        name: 'Seasoned',
        description: 'Flushing for 100 days',
        emoji: '🧂',
      },
      tenure,
      SEASONED_DAYS,
      DAYS,
    ),
    threshold(
      {
        id: 'veteran',
        // Renamed from "Veteran" (🗿). The id is unchanged on purpose: nothing
        // persists it — badges are recomputed from stats on every render — so
        // there is nothing to migrate, and keeping it means the rename is a
        // change to what this badge is *called* and to nothing else. Old
        // Faithful is a geyser, which puts it in the same water as the rest of
        // the set, and the idiom already means "reliable, for years", which is
        // exactly what a year of tenure measures.
        name: 'Old Faithful',
        description: 'Flushing for over a year',
        emoji: '⛲',
      },
      tenure,
      OLD_FAITHFUL_DAYS,
      DAYS,
    ),
    threshold(
      {
        id: 'landmark',
        name: 'Landmark',
        description: 'Flushing for two years',
        emoji: '🏛️',
      },
      tenure,
      LANDMARK_DAYS,
      DAYS,
    ),
  ];
}
