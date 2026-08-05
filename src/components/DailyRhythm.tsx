'use client';

import { useId } from 'react';
import { Skeleton } from './Skeleton';
import { hourLabel, spokenHour, RHYTHM_BUCKETS, type DayRhythm } from '@/lib/day-rhythm';
import styles from './DailyRhythm.module.css';

interface DailyRhythmProps {
  rhythm: DayRhythm;
  loading?: boolean;
  className?: string;
}

/**
 * The dial's geometry, in viewBox units.
 *
 * A square box with the clock's centre in the middle of it. Everything below is
 * a radius from that centre, so the only thing that has to be true is
 * `LABEL_TOP + half a label` ≤ `CENTRE` — otherwise "12am" is clipped by the
 * edge of the SVG. At the sizes here that leaves about 8 units of air.
 *
 * The box is deliberately not the rendered size: the CSS gives the <svg> a
 * width and the viewBox scales to it, so a 240-unit box drawn at 220px puts a
 * 13-unit label at just under 12px. Changing the card's width changes the type
 * size with it, which is the right behaviour for a dial and the wrong one for
 * body copy — hence nothing but the dial is drawn in here.
 */
const BOX = 240;
const CENTRE = BOX / 2;
/** Where every spoke starts: the inner edge of the ring, and the hole the peak
 *  hour sits in. */
const INNER_R = 62;
/** Where a full-height spoke ends. The tallest spoke of the day reaches this
 *  and nothing goes past it. */
const OUTER_R = 100;
/** Label radii. The sides sit closer in than the top and bottom because a
 *  label is wider than it is tall, and the box has to hold "6am" beside the
 *  ring without clipping it. */
const LABEL_R_VERTICAL = 114;
const LABEL_R_SIDE = 104;
/** How thick a spoke is. 24 spokes on a 62-unit inner radius are 16 units
 *  apart there, so 10 leaves a visible gap between neighbours at the tightest
 *  point of the ring. */
const SPOKE_WIDTH = 10;
/**
 * The shortest a spoke with anything in it may be.
 *
 * A single flush against a busy hour's forty is 2.5% of the ring, and a spoke
 * that short is indistinguishable from an hour with nothing in it — the same
 * floor, and the same reason, as the activity chart's `max(4px, …)`. An empty
 * hour still draws no spoke at all, only the track under it, so the floor
 * cannot make nothing look like something.
 */
const MIN_SPOKE = 7;

/** The four labels round the dial, and which hour each one marks. */
const DIAL_LABELS = [0, 6, 12, 18];

/** Polar to cartesian, with midnight at the top and the hours running
 *  clockwise — i.e. the way a clock does it, not the way `Math.sin` does. */
function point(hour: number, radius: number): { x: number; y: number } {
  const angle = (hour / RHYTHM_BUCKETS) * Math.PI * 2;
  return {
    x: round(CENTRE + radius * Math.sin(angle)),
    y: round(CENTRE - radius * Math.cos(angle)),
  };
}

/** Two decimals is under a thousandth of the dial and keeps the markup
 *  readable; the full float would put 17 digits in every attribute. */
function round(value: number): number {
  return Math.round(value * 100) / 100;
}

function countPhrase(count: number): string {
  return count === 1 ? '1 flush' : `${count.toLocaleString('en-US')} flushes`;
}

/**
 * What goes in the hole in the middle, and it is not always the peak hour.
 *
 * An account whose busiest hour holds a single flush has no busiest hour: every
 * hour it has ever flushed in is tied, `buildDayRhythm` hands back the earliest
 * of them, and printing that one as "busiest" would be a claim about somebody's
 * habits drawn from a three-way tie. Those accounts get the count instead,
 * which is the only thing the dial can honestly say about them — and by the
 * pigeonhole principle it is never larger than 24, so it fits the same slot.
 *
 * An account with nothing at all keeps the ring: the track alone reads as a
 * clock nobody has filled in yet, where a card with the dial removed reads as
 * something that failed to load.
 */
function hollow(
  total: number,
  max: number,
  peakHour: number | null,
): { value: string; label: string; small: boolean } {
  if (peakHour === null || total === 0) return { value: 'None', label: 'yet', small: true };
  if (max <= 1) {
    return { value: String(total), label: total === 1 ? 'flush' : 'flushes', small: false };
  }
  return { value: hourLabel(peakHour), label: 'busiest', small: false };
}

/**
 * When an account flushes, over a day.
 *
 * A ring of 24 spokes, one per hour, each as long as that hour is busy against
 * the busiest one. Under every spoke is a faint track running the full height,
 * so an hour with nothing in it is visibly an empty slot on a clock rather than
 * a gap where the drawing stopped — and so a quiet account still reads as a
 * dial instead of as three spikes floating in a box.
 *
 * The hole in the middle carries the one thing worth taking away — usually the
 * busiest hour, and see `hollow` for the two accounts it cannot say that about.
 * A reader cannot measure a spoke against its neighbours to the nearest flush,
 * and should not have to: the ring says whether this is a morning person or a
 * 2am person, and the middle puts a number on it.
 *
 * `role="img"` with a written-out label, like the activity chart on the same
 * page: the spokes are `<line>`s carrying pointer-only `<title>`s, so without
 * it the whole dial is silent to a screen reader.
 */
export default function DailyRhythm({
  rhythm,
  loading = false,
  className,
}: DailyRhythmProps): JSX.Element {
  const headingId = useId();
  const cardClass = className ? `${styles.card} ${className}` : styles.card;

  const hours = Array.isArray(rhythm?.hours) ? rhythm.hours : [];
  const max = Number.isFinite(rhythm?.max) ? rhythm.max : 0;
  const total = Number.isFinite(rhythm?.total) ? rhythm.total : 0;
  const peakHour = typeof rhythm?.peakHour === 'number' ? rhythm.peakHour : null;
  /** Only a real winner is drawn as one; see `hollow`. */
  const highlight = max > 1 ? peakHour : null;
  const centre = hollow(total, max, peakHour);

  const summary =
    peakHour === null
      ? 'Flushes by hour of the day. None to plot yet.'
      : highlight === null
        ? `Flushes by hour of the day, in your time zone. ${countPhrase(total)}, ` +
          'no more than one in any hour.'
        : `Flushes by hour of the day, in your time zone. Busiest at ${spokenHour(highlight)}, ` +
          `with ${countPhrase(hours[highlight] ?? 0)}.`;

  return (
    <section
      className={cardClass}
      aria-labelledby={headingId}
      aria-busy={loading ? true : undefined}
    >
      <h2 id={headingId} className={styles.heading}>
        <span className={styles.headingEmoji} aria-hidden="true">
          🕐
        </span>
        Daily rhythm
      </h2>

      {loading ? (
        <div className={styles.plot}>
          {/* The skeleton is aria-hidden, so the wait is announced here. */}
          <span role="status" className={styles.visuallyHidden}>
            Loading daily rhythm
          </span>
          <Skeleton width="13.75rem" height="13.75rem" radius="var(--r-pill)" />
        </div>
      ) : (
        <div className={styles.plot}>
          <svg
            className={styles.dial}
            viewBox={`0 0 ${BOX} ${BOX}`}
            role="img"
            aria-label={summary}
          >
            {/* Every hour's track, drawn first so the data sits on top of it.
                One pass rather than two over the same array keeps the two
                perfectly concentric — they share `point()` and the radii. */}
            {Array.from({ length: RHYTHM_BUCKETS }, (_, hour) => {
              const start = point(hour, INNER_R);
              const end = point(hour, OUTER_R);
              return (
                <line
                  key={`track-${hour}`}
                  className={styles.track}
                  x1={start.x}
                  y1={start.y}
                  x2={end.x}
                  y2={end.y}
                  strokeWidth={SPOKE_WIDTH}
                  strokeLinecap="round"
                />
              );
            })}

            {hours.map((count, hour) => {
              // An empty hour draws nothing: the track under it is already
              // saying "this hour, nothing in it", and a stub on top of that
              // would be a mark the reader has to tell apart from one flush.
              if (!(count > 0)) return null;

              const share = max > 0 ? Math.min(1, count / max) : 0;
              const length = Math.max(MIN_SPOKE, (OUTER_R - INNER_R) * share);
              const start = point(hour, INNER_R);
              const end = point(hour, INNER_R + length);

              return (
                <line
                  key={`spoke-${hour}`}
                  className={hour === highlight ? styles.spokePeak : styles.spoke}
                  x1={start.x}
                  y1={start.y}
                  x2={end.x}
                  y2={end.y}
                  strokeWidth={SPOKE_WIDTH}
                  strokeLinecap="round"
                >
                  <title>{`${hourLabel(hour)}: ${countPhrase(count)}`}</title>
                </line>
              );
            })}

            {DIAL_LABELS.map((hour) => {
              const at = point(
                hour,
                hour === 6 || hour === 18 ? LABEL_R_SIDE : LABEL_R_VERTICAL,
              );
              return (
                <text
                  key={`label-${hour}`}
                  className={styles.tick}
                  x={at.x}
                  y={at.y}
                  textAnchor="middle"
                  dominantBaseline="middle"
                >
                  {hourLabel(hour)}
                </text>
              );
            })}

            {/* The hole. "None / yet" is set at the label's size rather than
                the figure's: it is a state, not a number, and a word that big
                would shout the one thing on the card nobody needs shouted. */}
            <text
              className={centre.small ? styles.hollowValue : styles.peakValue}
              x={CENTRE}
              y={centre.small ? CENTRE - 8 : CENTRE - 4}
              textAnchor="middle"
              dominantBaseline="middle"
            >
              {centre.value}
            </text>
            <text
              className={styles.peakLabel}
              x={CENTRE}
              y={centre.small ? CENTRE + 12 : CENTRE + 24}
              textAnchor="middle"
              dominantBaseline="middle"
            >
              {centre.label}
            </text>
          </svg>
        </div>
      )}

      {/* Under the dial rather than over it: the reader can see it is a clock
          before being told, and what they cannot see is whose clock. */}
      <p className={styles.caption}>
        Every flush, by the hour it landed in <strong>your</strong> time zone.
      </p>
    </section>
  );
}
