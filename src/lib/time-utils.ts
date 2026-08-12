/**
 * Every date this app prints, in one place.
 *
 * Both formatters are pinned to en-US. The relative one used to fall through to
 * a bare `toLocaleDateString()`, which reads the host locale — so a flush older
 * than five weeks rendered `21/04/2026` during SSR on a UTC server and
 * `4/21/2026` while hydrating on a machine in London, which React reports as a
 * hydration mismatch. The absolute one existed three times in one directory,
 * each copy building the identical `Intl.DateTimeFormat`, two of them carrying
 * a comment claiming to pin the format the way the third does.
 */

/** Seconds in each unit the relative formatter steps through. */
const MINUTE = 60;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const WEEK = 7 * DAY;

/** Past this, "6w ago" stops being a useful answer and a date is better. */
const RELATIVE_LIMIT_WEEKS = 5;

/**
 * The date on a permalink, an unfurl card and a page title.
 *
 * UTC rather than the reader's zone, because the alternative is the same
 * permalink unfurling with two different dates in two regions for no reason a
 * reader could work out — and the OG card is rendered on a server whose zone is
 * nobody's.
 */
const ABSOLUTE_FORMAT = new Intl.DateTimeFormat('en-US', {
  day: 'numeric',
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC',
});

/** `21 April 2026`, or null for a timestamp that will not parse. */
export function formatFlushDate(dateString: string | null | undefined): string | null {
  if (!dateString) return null;
  const date = new Date(dateString);
  return Number.isNaN(date.getTime()) ? null : ABSOLUTE_FORMAT.format(date);
}

/**
 * How long ago, in the feed's shorthand.
 *
 * Two guards that were not here. An unparseable timestamp printed the literal
 * string "Invalid Date" into the row — reachable, because `createdAt` comes out
 * of a record body, which is whatever the author's client wrote, and one live
 * row in the index claims the year 1. And a timestamp in the future produced a
 * negative difference that fell into the first branch and read "just now",
 * which is the one thing it is not; clock skew between a PDS and this server
 * puts a fresh flush a few seconds ahead routinely, so that branch was right
 * for the common case by accident. Anything genuinely ahead now says "just now"
 * for the same reason, but a record dated next year says next year.
 *
 * @param now Injectable for tests. Defaults to the wall clock.
 */
export function formatRelativeTime(dateString: string | null | undefined, now = Date.now()): string {
  if (!dateString) return '';

  const date = new Date(dateString);
  const ms = date.getTime();
  if (Number.isNaN(ms)) return '';

  const diffInSeconds = Math.floor((now - ms) / 1000);

  // Ahead of us, but within the minute a skewed clock accounts for. Further
  // ahead than that is a real date and gets printed as one, below.
  if (diffInSeconds < 0) {
    return diffInSeconds > -MINUTE ? 'just now' : (formatFlushDate(dateString) ?? '');
  }

  if (diffInSeconds < MINUTE) return 'just now';
  if (diffInSeconds < HOUR) return `${Math.floor(diffInSeconds / MINUTE)}m ago`;
  if (diffInSeconds < DAY) return `${Math.floor(diffInSeconds / HOUR)}h ago`;
  if (diffInSeconds < WEEK) return `${Math.floor(diffInSeconds / DAY)}d ago`;

  const weeks = Math.floor(diffInSeconds / WEEK);
  if (weeks < RELATIVE_LIMIT_WEEKS) return `${weeks}w ago`;

  return formatFlushDate(dateString) ?? '';
}
