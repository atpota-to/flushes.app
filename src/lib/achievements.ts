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

/** One badge, unlocked or not. `progress` is what draws the bar on a locked
 *  badge, `detail` is what it says underneath. */
export interface Achievement {
  id: string;
  name: string;
  description: string;
  emoji: string;
  /**
   * The ladder this badge is a rung of, or absent when it stands alone.
   *
   * Every ladder reads one rising number against ascending targets — the seven
   * flush-count badges are all `totalCount`, the six streak badges are all
   * `longestStreak` — which is what makes them stackable: the unlocked tiers are
   * always a prefix, so "how far up" is a single number and the top one is the
   * one worth showing. Round the Clock and Full Week look like a pair and are
   * not one: they read different histograms and neither implies the other, so
   * they stay separate cards.
   */
  group?: string;
  /** 0..1 */
  progress: number;
  unlocked: boolean;
  /** Human-readable progress, e.g. "62 / 100 flushes". */
  detail: string;
}

/**
 * One tile in the grid: a whole ladder, or a single badge that has no ladder.
 *
 * Forty-nine badges is a lot of squares, and most of them are restatements —
 * somebody with 1,054 flushes has six near-identical tiles all reading "1,054
 * flushes" against a different target. Stacking collapses each ladder to the
 * rung its holder is standing on, which takes the grid from forty-nine tiles to
 * nineteen without hiding a single badge: the pips carry the ones below and the
 * progress bar carries the one above.
 */
export interface AchievementCard {
  /** The ladder's name, or the badge's id when it stands alone. Stable across
   *  renders, and the React key. */
  id: string;
  /**
   * The badge whose face the card wears: the highest unlocked rung, or the
   * lowest rung when none are unlocked yet.
   */
  face: Achievement;
  /** Every rung, in ascending order. A single entry for a standalone badge. */
  tiers: Achievement[];
  /** How many rungs are unlocked. */
  reached: number;
  /**
   * The rung being climbed towards, or null when the ladder is finished.
   *
   * This is what the card's progress bar draws, and it is the reason a stack
   * says more than the tiles it replaces rather than less: one tile now carries
   * both what somebody has done and what is next, where the flat grid put those
   * two facts in different halves of the page under different headings.
   */
  next: Achievement | null;
}

/**
 * Fold a badge list into cards, one per ladder.
 *
 * Grouping is by first appearance rather than by consecutive run, so a ladder
 * stays one card even if the display order is ever rearranged around it. Order
 * is otherwise preserved exactly: a ladder sits where its lowest rung sat,
 * which keeps the tracks in the sequence `computeAchievements` lays them out
 * in.
 *
 * `face` falls back to the lowest rung rather than to nothing when a ladder is
 * untouched, so an unstarted card still shows the thing to go and do — First
 * Flush rather than an empty socket.
 */
export function toAchievementCards(achievements: Achievement[]): AchievementCard[] {
  const cards: AchievementCard[] = [];
  const byGroup = new Map<string, AchievementCard>();

  for (const achievement of Array.isArray(achievements) ? achievements : []) {
    if (!achievement) continue;

    const group = achievement.group;
    if (!group) {
      cards.push({
        id: achievement.id,
        face: achievement,
        tiers: [achievement],
        reached: achievement.unlocked ? 1 : 0,
        next: achievement.unlocked ? null : achievement,
      });
      continue;
    }

    const existing = byGroup.get(group);
    if (existing) {
      existing.tiers.push(achievement);
      continue;
    }

    const card: AchievementCard = {
      id: group,
      face: achievement,
      tiers: [achievement],
      reached: 0,
      next: null,
    };
    byGroup.set(group, card);
    cards.push(card);
  }

  for (const card of cards) {
    // Computed by scanning rather than assumed from the prefix property. The
    // ladders all satisfy it today, and a future one that reads two different
    // numbers would break it silently — a scan costs nothing and cannot be
    // wrong.
    const unlocked = card.tiers.filter((tier) => tier.unlocked);
    card.reached = unlocked.length;
    card.face = unlocked.length > 0 ? unlocked[unlocked.length - 1] : card.tiers[0];
    card.next = card.tiers.find((tier) => !tier.unlocked) ?? null;
  }

  return cards;
}

/**
 * What the author actually wrote, counted from their own repo.
 *
 * Every other number in this module comes from the index. This one cannot: no
 * column in `get_flusher_profile_stats` carries the text of a flush, and the
 * profile page is already crawling the author's PDS for the flush list itself
 * — which the page treats as the authoritative answer to "what did they write",
 * the index having been measured drifting from the repo in both directions.
 *
 * So the badges below are fed from the crawl rather than from a new aggregate,
 * and that is the better source rather than a workaround. The crawl stops at
 * 2,000 records and the busiest account in existence has around 1,050, so today
 * it reaches every author's whole history; `counted` is carried anyway so a
 * future account past the ceiling is visible as a floor rather than mistaken
 * for a complete answer.
 *
 * Absent while the crawl is still running, which is why it is optional: the
 * badges read zero until the records land, in a section that is already showing
 * skeletons at that point.
 */
export interface AuthoredText {
  /** Flushes whose text is something other than the default. */
  custom: number;
  /** How many records that was counted over. */
  counted: number;
}

/**
 * Is this the text somebody typed, or the one the composer writes when they
 * type nothing?
 *
 * The stored default is `is flushing`, and the composer guarantees the "is "
 * prefix on everything else — it prepends one when the text does not already
 * start with it, and substitutes the whole default string for an empty box or a
 * bare "is". The prefix is therefore not a distinguishing feature and is
 * stripped before comparing, which also catches the older records that stored
 * `flushing` with no prefix at all.
 *
 * Case-folded, so "is Flushing" is the default too. Somebody who typed the
 * default word themselves has still said nothing the composer would not have
 * said for them, and a badge that counted the shift key would be a strange
 * thing to hold.
 */
export function isCustomFlushText(text: unknown): boolean {
  if (typeof text !== 'string') return false;
  const trimmed = text.trim().toLowerCase();
  // A bare "is" is one of the two things the composer swaps for the default
  // outright, so it has to be caught before the prefix strip below — stripping
  // needs the trailing space and would leave this one standing as "is".
  if (trimmed === '' || trimmed === 'is') return false;
  const body = trimmed.startsWith('is ') ? trimmed.slice(3).trim() : trimmed;
  return body !== '' && body !== 'flushing';
}

const MS_PER_DAY = 86_400_000;

/** The tenure ladder, in days since the first flush. */
const SETTLED_DAYS = 30;
const SEASONED_DAYS = 100;
const OLD_FAITHFUL_DAYS = 365;
const LANDMARK_DAYS = 730;

/** How long a silence has to be before returning from it is a comeback. */
const COMEBACK_GAP_DAYS = 30;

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
  /** The ladder this is a rung of. See `Achievement.group`. */
  group?: string;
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

  return { ...def, progress, unlocked, detail };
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
  return { ...def, progress: done ? 1 : 0, unlocked: done, detail };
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
 * The forty-nine badges, in display order.
 *
 * Ordered by track and then by tier within it — every flush-count badge
 * together, ascending, then every streak badge, and so on. The grid partitions
 * this into unlocked and locked but preserves source order inside each group,
 * so the ladder somebody is climbing reads in order on both sides of the split.
 *
 * Every badge here is completable, and that is a property worth keeping rather
 * than an accident. It was briefly untrue: One True Emoji wanted 90% of your
 * flushes on one glyph while Fickle wanted nothing above 20%, so no account
 * could hold both and "N of N unlocked" was a promise the counter could not
 * keep. Both are gone, along with two buddy tiers that asked for more people
 * than the network has. The test that guards this hands one account enough of
 * everything and asserts it clears the whole list.
 *
 * `now` is a parameter with a default so the time-relative badges (the tenure
 * ladder) can be tested against a fixed clock. `authored` is optional because
 * it comes from the profile page's crawl rather than from the index, and the
 * crawl is still running when this first renders — see `AuthoredText`.
 */
export function computeAchievements(
  stats: ProfileStats,
  now: Date = new Date(),
  authored: AuthoredText = { custom: 0, counted: 0 },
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

  const buddyCount = asArray(stats.buddies).length;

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
        group: 'flushes',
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
        group: 'flushes',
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
        group: 'flushes',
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
        group: 'flushes',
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
        group: 'flushes',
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
        group: 'flushes',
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
        group: 'flushes',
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
        group: 'days',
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
        group: 'days',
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
        group: 'days',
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
        group: 'streak',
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
        group: 'streak',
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
        group: 'streak',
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
        group: 'streak',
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
        group: 'streak',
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
        group: 'streak',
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
        group: 'busy-day',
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
        group: 'busy-day',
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
        group: 'early',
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
        group: 'early',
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
        group: 'early',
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
        group: 'night',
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
        group: 'night',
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
        group: 'night',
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
        group: 'emoji',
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
        group: 'emoji',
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
        group: 'emoji',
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
        group: 'emoji',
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
    // ---- What you wrote ----
    // Fed from the crawl rather than the index; see `AuthoredText`. Three tiers
    // and the first is one, because the thing worth marking is the habit
    // starting at all: the composer writes "is flushing" for you, so the first
    // flush that says anything else is a decision rather than a default.
    threshold(
      {
        id: 'said-something',
        name: 'Said Something',
        description: 'Post a flush with your own words',
        emoji: '✍️',
        group: 'text',
      },
      authored.custom,
      1,
      FLUSHES,
    ),
    threshold(
      {
        id: 'chatty',
        name: 'Chatty',
        description: '10 flushes with your own words',
        emoji: '💬',
        group: 'text',
      },
      authored.custom,
      10,
      FLUSHES,
    ),
    threshold(
      {
        id: 'storyteller',
        name: 'Storyteller',
        description: '50 flushes with your own words',
        emoji: '📝',
        group: 'text',
      },
      authored.custom,
      50,
      FLUSHES,
    ),

    // ---- When in the week ----
    threshold(
      {
        id: 'weekend-warrior',
        name: 'Weekend Warrior',
        description: '25 weekend flushes',
        emoji: '🎉',
        group: 'weekend',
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
        group: 'weekend',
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
        group: 'weekend',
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
        group: 'company',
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
        group: 'company',
      },
      companyTime,
      100,
      FLUSHES,
    ),

    // ---- Other people ----
    // Two tiers, where there were four. Networked at 25 buddies and In Sync at
    // ten syncs with one person were both retired rather than reclassified:
    // there are 257 accounts in the index and most have flushed once or twice,
    // so the pool that could ever become a buddy is small enough that those two
    // were facts about the size of the network rather than about the person.
    // Five and ten are reachable by anybody who flushes at the times other
    // people do.
    threshold(
      {
        id: 'social',
        name: 'Social Flusher',
        description: 'Flush within 5 minutes of 5 different people, twice each',
        emoji: '🤝',
        group: 'buddies',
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
        group: 'buddies',
      },
      buddyCount,
      10,
      BUDDIES,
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
        group: 'tenure',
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
        group: 'tenure',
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
        group: 'tenure',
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
        group: 'tenure',
      },
      tenure,
      LANDMARK_DAYS,
      DAYS,
    ),
  ];
}
