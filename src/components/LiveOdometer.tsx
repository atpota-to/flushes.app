'use client';

import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { Skeleton } from './Skeleton';
import styles from './LiveOdometer.module.css';

interface LiveOdometerProps {
  value: number;
  label?: string;
  loading?: boolean;
}

/**
 * React's `CSSProperties` has no slot for custom properties. Intersecting a
 * pattern index signature onto it adds one, where `as CSSProperties` on the
 * whole object would also switch off the checking of `transform`.
 */
type StripStyle = CSSProperties & Record<`--${string}`, string>;

/** What one column paints for the digit it is currently showing. */
interface Roll {
  /** The count that was on screen before this one. */
  from: number;
  /**
   * Alternates so the CSS animation restarts; see `.rollA`/`.rollB`. A change
   * that lands mid-roll therefore starts from the digit the interrupted roll
   * was heading for rather than from where the strip had got to — under a
   * firehose that reads as the column catching up, which is the direction it
   * was already travelling, and it costs at most a fraction of one cell.
   */
  parity: 0 | 1;
}

/** The snapshot the strips are currently painting. */
interface Paint {
  count: number;
  loading: boolean;
  /** The roll to run for this count, or null to appear without one. */
  roll: Roll | null;
}

const DIGITS_PER_COPY = 10;

/**
 * Every column stacks 0-9 twice.
 *
 * The second copy is what lets a wrap roll the way the number actually moved:
 * on a rising count 9 -> 0 lands on the second copy's zero, one cell further
 * along, instead of dragging the strip backwards through eight digits the count
 * never passed through. Cell n and cell n + 10 paint the same glyph, so the
 * strip settling from one to the other at the end of the animation is invisible
 * and needs no cleanup pass — which is the entire reason this is 20 cells and
 * not 10.
 */
const STRIP_CELLS = Array.from(
  { length: DIGITS_PER_COPY * 2 },
  (_, index) => index % DIGITS_PER_COPY,
);

/** translateY percentages are a share of the strip's own height, and the strip
 *  is `STRIP_CELLS.length` cells tall. */
const CELL_PERCENT = 100 / STRIP_CELLS.length;

/** Ceiling on how often the total may be spoken. See the announce effect. */
const ANNOUNCE_INTERVAL_MS = 10_000;

/**
 * Pinned to en-US, like the streak and milestone labels: this string is built
 * once on the server and again during hydration, and a host-locale format can
 * group digits differently between the two, which React reports as a mismatch
 * and recovers from by throwing the server markup away.
 */
const NUMBER_FORMAT = new Intl.NumberFormat('en-US');

/**
 * `value` being typed `number` is a claim about the caller's arithmetic, not
 * something TypeScript can check at runtime. The home page seeds this from a
 * JSON total and then adds and subtracts firehose events, so a key the API did
 * not send arrives as `undefined` and paints "NaN", and one delete more than
 * there were creates paints "-1". A zero is wrong too, but it is the only one
 * of the three that does not look broken.
 */
function safeCount(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  return Math.floor(value);
}

/** The digit a formatted character carries, or null for a grouping separator. */
function digitOf(char: string | undefined): number | null {
  if (char === undefined) return null;
  const code = char.charCodeAt(0);
  return code >= 48 && code <= 57 ? code - 48 : null;
}

function offsetOf(cell: number): string {
  return `${-(cell * CELL_PERCENT)}%`;
}

/**
 * Which cell one column starts and finishes on.
 *
 * Both ends are always within the 20-cell strip, and both are congruent mod 10
 * to the digit they paint, so the resting transform underneath the animation is
 * always the same glyph as whichever end the fill is holding.
 *
 * The `from === to` case is not redundant: a count that moves by exactly ten
 * leaves the units column alone, and without this it would be handed
 * `to + 10` and spin a full turn to land back where it started.
 */
function rollCells(from: number, to: number, rising: boolean): [number, number] {
  if (from === to) return [to, to];
  if (rising) return [from, to > from ? to : to + DIGITS_PER_COPY];
  return [to < from ? from : from + DIGITS_PER_COPY, to];
}

/**
 * A counter that rolls each digit to its new value.
 *
 * Two things about this component are load-bearing and easy to undo:
 *
 * 1. The visible number is `aria-hidden`. It has to be — every column holds all
 *    twenty cells at all times, so exposing it would give a screen reader
 *    "01234567890123456789" per digit. The accessible copy is the single
 *    polite live region at the bottom, which carries the total and nothing
 *    else.
 * 2. That live region updates at most once every ten seconds. Wired to the
 *    firehose this component can tick several times a second, and a live region
 *    that fires on every tick makes the whole page unusable with a screen
 *    reader: the queue never drains and no other content can be read over it.
 *    The price is that the accessible total can trail the visible one by up to
 *    ten seconds, which for a global counter nobody is reading digit by digit
 *    is the right side of that trade.
 *
 * `label` is what gives the announcement its meaning ("12,345 flushes"), so
 * callers should pass one; without it the region speaks a bare number.
 */
export default function LiveOdometer({ value, label, loading = false }: LiveOdometerProps) {
  const count = safeCount(value);

  const [paint, setPaint] = useState<Paint>({ count, loading, roll: null });
  // Seeded with the mount value so the region is never empty for a reader
  // arriving mid-stream, and so the first thing it holds is content it was
  // created with — which is the case screen readers do not announce.
  const [spoken, setSpoken] = useState(count);

  const latestCountRef = useRef(count);
  const lastSpokenAtRef = useRef(0);
  const announceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    latestCountRef.current = count;

    // Nothing is announced from behind the skeleton: the live region is not in
    // the DOM yet, and stamping the throttle here would then swallow the first
    // real change for up to ten seconds after the number appears.
    if (loading) return;

    const speak = () => {
      announceTimerRef.current = null;
      lastSpokenAtRef.current = Date.now();
      setSpoken(latestCountRef.current);
    };

    // A trailing announcement is already booked, and it reads
    // `latestCountRef` when it fires, so it will speak this change too.
    if (announceTimerRef.current !== null) return;

    const waited = Date.now() - lastSpokenAtRef.current;
    if (waited >= ANNOUNCE_INTERVAL_MS) {
      speak();
      return;
    }
    announceTimerRef.current = setTimeout(speak, ANNOUNCE_INTERVAL_MS - waited);
  }, [count, loading]);

  // Unmount only, deliberately. Clearing the timer from the effect above would
  // cancel the booked announcement on every tick that arrives before it fires,
  // so under a firehose the total would only ever be spoken once the stream
  // went quiet for a full ten seconds — the opposite of what a throttle is for.
  useEffect(
    () => () => {
      if (announceTimerRef.current !== null) clearTimeout(announceTimerRef.current);
    },
    [],
  );

  // Adjusting state during render, rather than in an effect. An effect runs
  // after the commit that already moved every strip to its new resting
  // transform, so the reader would see the new number for a frame, then watch
  // it jump back to the old one and roll forwards again. Setting it here means
  // the animation and the transform it animates from land in the same commit.
  // React re-runs this component immediately and throws the current pass away.
  if (paint.count !== count || paint.loading !== loading) {
    const rolled =
      // Coming out of, or going into, the skeleton: there is nothing on screen
      // to roll from, so the first real number appears rather than animating in
      // from a value the reader never saw.
      loading || paint.loading || paint.count === count
        ? null
        : { from: paint.count, parity: paint.roll?.parity === 0 ? (1 as const) : (0 as const) };
    setPaint({ count, loading, roll: rolled });
  }

  const chars = Array.from(NUMBER_FORMAT.format(count));
  const previousChars = paint.roll ? Array.from(NUMBER_FORMAT.format(paint.roll.from)) : null;
  const rising = paint.roll ? count > paint.roll.from : true;
  const rollClass = paint.roll === null ? null : paint.roll.parity === 0 ? styles.rollA : styles.rollB;

  const spokenTotal = NUMBER_FORMAT.format(spoken);

  return (
    <span className={styles.odometer} aria-busy={loading || undefined}>
      {loading ? (
        <span className={styles.numberSlot}>
          {/* Sized in em against the same font-size the digits use, and in the
              height the digit window uses, so the placeholder occupies the box
              the number will and the header does not jump when the first count
              lands. 4.5em is a seven-figure count with its two separators,
              which is the scale this app's counter runs at. */}
          <Skeleton width="4.5em" height="var(--odo-cell)" radius="var(--radius-sm)" />
        </span>
      ) : (
        <span className={styles.number} aria-hidden="true">
          {chars.map((char, index) => {
            // Columns are keyed by distance from the last character, never by
            // index from the front. 999 -> 1,000 then adds a column at the head
            // and leaves the other three alone; keyed from the front, every
            // column would inherit a different digit's animation and the whole
            // number would churn. En-US grouping puts a separator at exactly
            // the places congruent to 3 mod 4, whatever the magnitude, so a
            // place never changes between a digit and a comma.
            const place = chars.length - 1 - index;
            const digit = digitOf(char);

            if (digit === null) {
              return (
                <span key={`sep-${place}`} className={styles.separator}>
                  {char}
                </span>
              );
            }

            const previous =
              previousChars === null
                ? null
                : digitOf(previousChars[previousChars.length - 1 - place]);

            // A column the previous count did not have is mounting for the
            // first time. It gets no travel, so the animation it inherits on
            // mount is a no-op instead of a spin out of a digit that was never
            // there.
            const [fromCell, toCell] =
              previous === null ? [digit, digit] : rollCells(previous, digit, rising);

            const stripStyle: StripStyle = {
              transform: `translateY(${offsetOf(digit)})`,
              '--odo-from': offsetOf(fromCell),
              '--odo-to': offsetOf(toCell),
            };

            return (
              <span key={`digit-${place}`} className={styles.column}>
                <span
                  className={rollClass === null ? styles.strip : `${styles.strip} ${rollClass}`}
                  style={stripStyle}
                >
                  {STRIP_CELLS.map((cell, cellIndex) => (
                    <span key={cellIndex} className={styles.cell}>
                      {cell}
                    </span>
                  ))}
                </span>
              </span>
            );
          })}
        </span>
      )}

      {label ? (
        <span className={styles.label} aria-hidden="true">
          {label}
        </span>
      ) : null}

      {/* Distinct keys so React builds a new element for each state rather than
          turning the loading status into the live region in place: a region
          that gains `aria-live` in the same commit as new text is announced by
          some screen readers and not others, and the initial total is the one
          thing here that should never be announced. */}
      {loading ? (
        <span key="odometer-loading" role="status" className={styles.visuallyHidden}>
          {label ? `Loading ${label}` : 'Loading count'}
        </span>
      ) : (
        <span
          key="odometer-total"
          className={styles.visuallyHidden}
          aria-live="polite"
          aria-atomic="true"
        >
          {label ? `${spokenTotal} ${label}` : spokenTotal}
        </span>
      )}
    </span>
  );
}
