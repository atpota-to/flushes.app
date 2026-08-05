/**
 * The dial beside the identity on a profile: one account's day, twenty-four
 * buckets of it, from midnight round to midnight.
 *
 * ## Why this is not read off the index
 *
 * `/api/flushes/profile-stats` already returns an `hourHistogram`, the page
 * already fetches it, and this module still exists — so the choice needs
 * stating. That histogram is bucketed by Postgres in **UTC**, which is the
 * right call there: `computeAchievements` reads it to decide whether somebody
 * is an Early Bird, and a badge that different readers unlocked at different
 * times because they live in different places would not be a badge.
 *
 * A dial is a different question. It answers "when does this person go?", and
 * the reader can only understand an hour against a clock they can see. The
 * page already answers that question once, in the Roll Up's "most frequent
 * time", and it answers it in local time — so a dial in UTC would put two
 * different peak hours for the same account on one page, five hours apart, with
 * nothing on screen to explain why. That is the same failure as two disagreeing
 * totals, which the note at the top of the profile page has already been
 * through once.
 *
 * So this reads local hours off the crawled records, exactly as the Roll Up
 * does, and the two agree by construction. What it gives up is history beyond
 * `MAX_PROFILE_RECORDS`; what it buys is a number the reader can act on.
 *
 * ## Which local, and whose
 *
 * `Date#getHours` is the *viewer's* timezone, not the author's. The lexicon
 * record carries an instant and no zone, so there is nothing here to shift it
 * back by — a flush made at 8am in Berlin is drawn at 2am for someone reading
 * in Denver, and the card says so in words rather than pretending otherwise.
 * `im.flushing.right.now` growing a `tz` field is the only real fix, and this
 * function is where it would land.
 *
 * Nothing here calls `new Date()`: the dates come in, the buckets come out, and
 * a test can assert a peak at 9pm without waiting for one.
 */

/** How many buckets a day is cut into. One per hour, and not negotiable: the
 *  dial is a clock face and a clock face has 24 hours on it. */
export const RHYTHM_BUCKETS = 24;

export interface DayRhythm {
  /** Counts by local hour, index 0 = midnight. Always 24 long, zero-filled. */
  hours: number[];
  /** The busiest bucket's count. 0 when there is nothing to plot. */
  max: number;
  /** Every flush that landed in a bucket, i.e. every dated flush. */
  total: number;
  /**
   * The busiest hour, or null when nothing was plotted.
   *
   * The earliest hour wins a tie, which matters more than it looks: an account
   * with three flushes has three-way ties everywhere, and picking one at
   * random would move the headline figure on every render for the same data.
   */
  peakHour: number | null;
}

const EMPTY: DayRhythm = {
  hours: new Array<number>(RHYTHM_BUCKETS).fill(0),
  max: 0,
  total: 0,
  peakHour: null,
};

/** A fresh zero-filled day. `EMPTY.hours` is shared, so it is never handed out
 *  as a bucket array anything might write into. */
const emptyHours = () => new Array<number>(RHYTHM_BUCKETS).fill(0);

/**
 * Counts by hour, in the timezone the page is being read in.
 *
 * An unparseable date is skipped rather than counted at midnight, which is
 * where `getHours()` on an Invalid Date would put it — a run of unparseable
 * timestamps would otherwise draw a spike at 12am that no flush is behind.
 */
export function buildDayRhythm(dates: readonly Date[]): DayRhythm {
  if (!Array.isArray(dates) || dates.length === 0) return { ...EMPTY, hours: emptyHours() };

  const hours = emptyHours();
  let total = 0;

  for (const date of dates) {
    if (!(date instanceof Date)) continue;
    const time = date.getTime();
    if (!Number.isFinite(time)) continue;
    hours[date.getHours()] += 1;
    total += 1;
  }

  if (total === 0) return { ...EMPTY, hours };

  let max = 0;
  let peakHour = 0;
  for (let hour = 0; hour < RHYTHM_BUCKETS; hour++) {
    if (hours[hour] > max) {
      max = hours[hour];
      peakHour = hour;
    }
  }

  return { hours, max, total, peakHour };
}

/**
 * "12am", "9pm" — the compact form, for a label sitting inside the dial.
 *
 * Written out rather than taken from `toLocaleTimeString`, for the same reason
 * the graph's month names are literals: this string is produced during SSR and
 * again while hydrating, and anything that reads the host locale can differ
 * between the two renders, which React reports as a mismatch and recovers from
 * by throwing the server's markup away.
 */
export function hourLabel(hour: number): string {
  const clamped = ((Math.floor(hour) % RHYTHM_BUCKETS) + RHYTHM_BUCKETS) % RHYTHM_BUCKETS;
  const period = clamped < 12 ? 'am' : 'pm';
  const twelve = clamped % 12 === 0 ? 12 : clamped % 12;
  return `${twelve}${period}`;
}

/** The same hour with a space in it, for a sentence a screen reader will say
 *  out loud: "9pm" is read as one word by some engines. */
export function spokenHour(hour: number): string {
  return hourLabel(hour).replace(/(am|pm)$/, ' $1');
}
