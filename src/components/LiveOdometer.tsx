'use client';

import {
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
} from 'react';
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
 * How many spare cells sit above the first copy of 0-9.
 *
 * The roll is eased with `--spring`, the system's signature easing, which
 * overshoots its target by about 10% before settling. The longest travel a
 * column can make is nine cells — see `rollCells`, where `from === to` is
 * short-circuited and every other case lands in 1..9 — so the strip runs up to
 * 0.88 of a cell past whichever end it was heading for. Something has to be
 * painted there, or a column falling to 0 shows a sliver of nothing above the
 * zero and a column rising onto the far end of the strip shows one below.
 *
 * The trailing spare comes free: cells 0..18 are the only ones `rollCells` can
 * name, so the second copy's final cell is already unused and absorbs a rising
 * overshoot. This constant is the leading one. It paints a 9, which is the
 * digit a column falling to 0 is arriving from, so the sliver that shows during
 * the overshoot is exactly what a mechanical odometer would have there.
 */
const OVERSHOOT_LEAD = 1;

/**
 * Every column stacks 0-9 twice, under one spare cell.
 *
 * The second copy is what lets a wrap roll the way the number actually moved:
 * on a rising count 9 -> 0 lands on the second copy's zero, one cell further
 * along, instead of dragging the strip backwards through eight digits the count
 * never passed through. Cell n and cell n + 10 paint the same glyph, so the
 * strip settling from one to the other at the end of the animation is invisible
 * and needs no cleanup pass — which is the entire reason this is two copies and
 * not one.
 */
const STRIP_CELLS = Array.from(
  { length: OVERSHOOT_LEAD + DIGITS_PER_COPY * 2 },
  (_, index) => (index + DIGITS_PER_COPY - OVERSHOOT_LEAD) % DIGITS_PER_COPY,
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

/**
 * Where the strip has to sit for a logical cell — an index into the two copies,
 * 0..19 — to be the one showing. Every logical cell is one row further down the
 * strip than its index suggests, because `OVERSHOOT_LEAD` rows precede it.
 */
function offsetOf(cell: number): string {
  return `${-((cell + OVERSHOOT_LEAD) * CELL_PERCENT)}%`;
}

const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';

/**
 * One MediaQueryList for the whole page rather than one per read: the snapshot
 * function below runs on every render, and wired to the firehose this component
 * renders several times a second.
 */
let reducedMotionMedia: MediaQueryList | null = null;

function reducedMotionList(): MediaQueryList | null {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return null;
  if (reducedMotionMedia === null) reducedMotionMedia = window.matchMedia(REDUCED_MOTION_QUERY);
  return reducedMotionMedia;
}

function subscribeReducedMotion(onStoreChange: () => void): () => void {
  const media = reducedMotionList();
  // Safari below 14 has matchMedia but no addEventListener on what it returns.
  // The snapshot still reads correctly there; only a change made while the page
  // is already open is missed, and the stylesheet's own reduced-motion block
  // covers that case anyway.
  if (media === null || typeof media.addEventListener !== 'function') return () => {};
  media.addEventListener('change', onStoreChange);
  return () => media.removeEventListener('change', onStoreChange);
}

function readReducedMotion(): boolean {
  return reducedMotionList()?.matches ?? false;
}

/**
 * The server cannot know the viewer's preference and guessing would make the
 * hydration render disagree with the server one. React uses this for the first
 * client render and swaps to the real snapshot immediately afterwards — which
 * costs nothing, because the first render never rolls: there is no previous
 * count on screen to roll from.
 */
function readReducedMotionOnServer(): boolean {
  return false;
}

/**
 * Which cell one column starts and finishes on.
 *
 * Both ends are always a logical cell in 0..18, and both are congruent mod 10
 * to the digit they paint, so the resting transform underneath the animation is
 * always the same glyph as whichever end the fill is holding. That 0..18 bound
 * is what `OVERSHOOT_LEAD` is derived from — it is why the strip's own last
 * cell is free to absorb an overshoot.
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
 *    twenty-one cells at all times, so exposing it would give a screen reader
 *    "901234567890123456789" per digit. The accessible copy is the single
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

  // Where the reduced-motion decision has to be made.
  //
  // The roll is a CSS animation, but its travel is not: `--odo-from` and
  // `--odo-to` are computed here, per column, per tick, and written as inline
  // styles. A media query can switch an animation off; it cannot stop this
  // component describing a roll in the first place, and it does not run on the
  // one branch — the JSX below — that decides whether a column gets a roll
  // class at all. Reading the preference here means a reader who asked for less
  // motion is never handed one, and the module's own reduced-motion block is
  // left as the backstop for the window before hydration.
  const reducedMotion = useSyncExternalStore(
    subscribeReducedMotion,
    readReducedMotion,
    readReducedMotionOnServer,
  );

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
  // `paint.roll` still describes the change that just landed even under reduced
  // motion — it is what `rising` and the per-column cells are derived from, and
  // those decide which glyph each strip rests on. Only the class that would
  // animate the journey is withheld, so the column snaps to the new digit.
  const rollClass =
    paint.roll === null || reducedMotion
      ? null
      : paint.roll.parity === 0
        ? styles.rollA
        : styles.rollB;

  const spokenTotal = NUMBER_FORMAT.format(spoken);

  return (
    <span className={styles.odometer} aria-busy={loading || undefined}>
      {loading ? (
        <span className={styles.numberSlot}>
          {/* Sized in em against the same font-size the digits use, and in the
              height one tile uses, so the placeholder occupies the box the
              number will and the header does not jump when the first count
              lands.

              9em is a seven-figure count — the scale this app's counter runs at
              — measured against the geometry the stylesheet declares: seven
              tiles of one digit plus 2 * --odo-pad, two --odo-sep separators,
              and the eight --odo-gap gutters between the nine of them.

              The radius does not currently reach anything: Skeleton.module.css
              forces --r-pill with !important so every placeholder in the app is
              a pill, which is the right call for a loading state and is what
              this renders as. --r-sm is passed anyway so that if that override
              is ever lifted this lands on a system token and matches the tiles,
              rather than on the prop's 4px default from the old design. */}
          <Skeleton width="9em" height="var(--odo-cell)" radius="var(--r-sm)" />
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
