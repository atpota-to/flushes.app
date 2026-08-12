'use client';

import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';

/**
 * `useLayoutEffect` on the client, `useEffect` on the server.
 *
 * This component is inside a client page but Next still renders it once on the
 * server, where a layout effect cannot run and React says so on stderr. The
 * effect below only positions a scroll container, which has no server-side
 * meaning at all.
 */
const useIsomorphicLayoutEffect = typeof window !== 'undefined' ? useLayoutEffect : useEffect;
import { Skeleton } from './Skeleton';
import { buildContributionGraph, contributionLevel } from '@/lib/contribution-graph';
import type { ContributionGraph as GraphData } from '@/lib/contribution-graph';
import type { DayCount } from '@/lib/types/stats';
import styles from './ContributionGraph.module.css';

interface ContributionGraphProps {
  days: DayCount[];
  today?: Date;
  loading?: boolean;
  className?: string;
}

/**
 * Full month names as literals.
 *
 * Same reasoning as the short table in `contribution-graph.ts`: these strings
 * are produced during SSR and again during hydration, and anything derived
 * from the host locale (`toLocaleDateString`, `Intl.DateTimeFormat` with no
 * locale) can differ between the two renders, which React reports as a
 * hydration mismatch and recovers from by throwing the server markup away.
 */
const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

/**
 * Row labels, Sunday first, to match `GraphWeek.cells`.
 *
 * Only Monday, Wednesday and Friday are named — the GitHub convention — because
 * the rows are 11px on a 14px pitch and seven stacked letters at a legible size
 * would be taller than the grid they label. The three that are shown are enough
 * to orient the other four.
 */
const WEEKDAY_LABELS = ['', 'M', '', 'W', '', 'F', ''];

/**
 * Pinned to en-US, like the streak and milestone labels: a host-locale
 * `toLocaleString()` groups digits differently between the server render and
 * the hydration render, and "1,204" versus "1204" in a title attribute is a
 * hydration mismatch like any other.
 */
function formatCount(count: number): string {
  return count.toLocaleString('en-US');
}

/** "No flushes" / "1 flush" / "1,204 flushes". */
function countPhrase(count: number): string {
  if (count <= 0) return 'No flushes';
  return count === 1 ? '1 flush' : `${formatCount(count)} flushes`;
}

/**
 * The window, in words, for the sentence the total sits in.
 *
 * Every number this component prints is a total *of the last year*, and a bare
 * figure under a heat map reads as a lifetime count — which on a live account
 * measured on 2026-08-03 would be 595 where the truth is 720, because the first
 * 125 flushes predate the grid. GitHub says "N contributions in the last year"
 * for precisely this reason, and it is why nobody misreads that graph.
 *
 * A year is named as a year rather than as 365 days: the number is the window's
 * implementation, and "in the last 365 days" invites the reader to work out
 * which day fell off. 366 is here for the leap-year window, should the range
 * ever be derived from the calendar rather than fixed.
 */
function windowPhrase(rangeDays: number): string {
  if (rangeDays >= 365 && rangeDays <= 366) return 'in the last year';
  if (rangeDays === 1) return 'today';
  return `in the last ${formatCount(rangeDays)} days`;
}

/**
 * "12 March 2026" from a `YYYY-MM-DD` key.
 *
 * Split rather than parsed: `new Date('2026-03-12')` is midnight *UTC* and
 * reading it back with `getDate()` returns the 11th for every viewer west of
 * Greenwich, which is the exact off-by-one-day bug the library goes to lengths
 * to avoid. The key is already the UTC calendar date, so there is nothing to
 * convert — only to reformat.
 */
function formatDayLabel(key: string): string {
  const [year, month, day] = key.split('-');
  const name = MONTH_NAMES[Number(month) - 1];
  if (!name || !year || !day) return key;
  return `${Number(day)} ${name} ${Number(year)}`;
}

/** Ceiling for the probe below. Far past the top band's floor of 7, so the
 *  walk always reaches the open-ended level whatever the bands are retuned to. */
const LEGEND_PROBE_LIMIT = 64;

/**
 * Build the legend by asking `contributionLevel` where its bands are, rather
 * than restating "1 / 2-3 / 4-6 / 7+" here.
 *
 * The thresholds live in one place on purpose (the library exports the
 * function for exactly this), and a legend that hardcoded them would keep
 * claiming the old bands the first time someone retunes the scale — a colour
 * key that disagrees with the colours is worse than no key at all.
 */
function buildLegendBands(): { level: 0 | 1 | 2 | 3 | 4; label: string }[] {
  const bands: { level: 0 | 1 | 2 | 3 | 4; min: number; max: number }[] = [];

  for (let count = 0; count <= LEGEND_PROBE_LIMIT; count += 1) {
    const level = contributionLevel(count);
    const current = bands[bands.length - 1];
    if (current && current.level === level) {
      current.max = count;
    } else {
      bands.push({ level, min: count, max: count });
    }
  }

  return bands.map((band, index) => {
    // The last band is open-ended: the probe stopped at 64, the band does not.
    if (index === bands.length - 1) {
      return { level: band.level, label: `${formatCount(band.min)} or more flushes` };
    }
    if (band.min === band.max) {
      return { level: band.level, label: countPhrase(band.min) };
    }
    return {
      level: band.level,
      label: `${formatCount(band.min)}–${formatCount(band.max)} flushes`,
    };
  });
}

const LEGEND_BANDS = buildLegendBands();

/** Indexed by `GraphCell.level`, which the library types as 0|1|2|3|4. */
const LEVEL_CLASSES = [
  styles.level0,
  styles.level1,
  styles.level2,
  styles.level3,
  styles.level4,
];

interface RangeSummary {
  /** First and last day the grid actually draws, for the range sentence. */
  firstDate: string | null;
  lastDate: string | null;
  /** Earliest day hitting `maxCount`; stable when several days tie. */
  busiestDate: string | null;
  activeDays: number;
}

function summarise(graph: GraphData): RangeSummary {
  let firstDate: string | null = null;
  let lastDate: string | null = null;
  let busiestDate: string | null = null;
  let activeDays = 0;

  for (const week of graph.weeks) {
    for (const cell of week.cells) {
      if (!cell) continue;
      if (firstDate === null) firstDate = cell.date;
      lastDate = cell.date;
      if (cell.count > 0) {
        activeDays += 1;
        if (busiestDate === null && cell.count === graph.maxCount) busiestDate = cell.date;
      }
    }
  }

  return { firstDate, lastDate, busiestDate, activeDays };
}

/**
 * The whole graph in one sentence, used as the `aria-label` of the single
 * `role="img"`.
 *
 * This is the entire accessible content of the visualisation, so it has to
 * carry what a sighted reader takes from the picture: how much, over what
 * window, how concentrated, and which direction the shading runs.
 */
function describeGraph(graph: GraphData, summary: RangeSummary): string {
  const { firstDate, lastDate, busiestDate, activeDays } = summary;
  const rangeDays = graph.rangeDays;
  if (firstDate === null || lastDate === null) return 'Flush activity heat map.';

  // Both ends named outright rather than "in the last year": this is the whole
  // accessible content of the picture, and the exact dates are what a sighted
  // reader gets from the month labels along the top.
  const range = `between ${formatDayLabel(firstDate)} and ${formatDayLabel(lastDate)}`;
  if (graph.totalInRange <= 0) {
    return `Flush activity heat map. No flushes ${range}. Each square is one day.`;
  }

  const busiest = busiestDate
    ? ` Busiest day: ${countPhrase(graph.maxCount)} on ${formatDayLabel(busiestDate)}.`
    : '';

  return (
    `Flush activity heat map. ${countPhrase(graph.totalInRange)} ${range}, ` +
    `on ${formatCount(activeDays)} of ${formatCount(rangeDays)} days.${busiest}` +
    ' Each square is one day; darker squares mean more flushes.'
  );
}

/**
 * A year of flushes as a GitHub-style heat map.
 *
 * ## One image, not 371 controls
 *
 * A 53-week grid is 371 cells. Giving each one a label and a tab stop would be
 * the kind of accessibility that measures well and is unusable: a screen reader
 * user would tab past a year of "no flushes on 4 August 2025" to reach whatever
 * follows the graph. So the grid is a single `role="img"` whose `aria-label` is
 * the summary a sighted reader takes from the picture, the cells are inert and
 * hidden from assistive technology, and the same numbers are on screen as text
 * underneath. `title` on each cell is a pointer-only affordance — it does
 * nothing for a keyboard or a touch reader — which is exactly why the totals
 * are spelled out in text rather than left to the shading to imply.
 *
 * ## The grid scrolls, the page does not
 *
 * 53 columns is about 740px, and a phone is 360px. The overflow is owned by the
 * scroll container inside this card, so the widest thing on the page stays
 * inside a box the reader can swipe; letting it reach `<body>` would make every
 * other section of the profile page scroll sideways with it.
 *
 * Layout, level bucketing and month labels all come from
 * `@/lib/contribution-graph` — this file draws what that returns and computes
 * nothing about dates itself beyond reformatting the `YYYY-MM-DD` keys.
 */
export default function ContributionGraph({
  days,
  today,
  loading = false,
  className,
}: ContributionGraphProps) {
  const scrollerRef = useRef<HTMLDivElement>(null);

  /**
   * `today` is optional, so the clock is read once per mount rather than on
   * every render: a parent that re-renders either side of UTC midnight would
   * otherwise rebuild the grid against a different anchor column and shift
   * every cell one place sideways mid-read. Callers that server-render this
   * component should pass `today` explicitly — the server's idea of the current
   * UTC day and the browser's can differ, and that difference hydrates as a
   * mismatch.
   */
  const [fallbackToday] = useState(() => new Date());

  const graph = useMemo(
    // `days` is jsonb from an RPC by the time it reaches here, so the array in
    // the props type is a claim TypeScript cannot check; the library iterates
    // it, and a non-array would throw rather than render empty.
    () => buildContributionGraph(Array.isArray(days) ? days : [], today ?? fallbackToday),
    [days, today, fallbackToday],
  );
  const summary = useMemo(() => summarise(graph), [graph]);

  /**
   * Open on the recent end. The grid is anchored so that today is the rightmost
   * column, and a scroll container starts at its left edge — on a phone that
   * means the first thing on screen is last August and today is 400px out of
   * view. Not smooth-scrolled: this is an initial position, not an animation,
   * so there is no motion to suppress.
   *
   * Deliberately not keyed on `graph`: the profile page rebuilds that object
   * whenever its `days` array is re-fetched, and re-running this then would
   * yank the grid back to the right under a reader who had scrolled left.
   *
   * A layout effect, so the position is set in the same frame the grid is
   * painted in. As an ordinary effect the browser painted the grid at its left
   * edge first — last August, on a phone — and then jumped it to today, which
   * reads as the component correcting a mistake rather than opening where it
   * meant to.
   */
  useIsomorphicLayoutEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    scroller.scrollLeft = scroller.scrollWidth;
  }, [loading, graph.weeks.length]);

  const cardClass = className ? `${styles.card} ${className}` : styles.card;

  if (loading) {
    return (
      <div className={cardClass} aria-busy="true">
        {/* The skeletons are aria-hidden, so the wait is announced here. */}
        <span role="status" className={styles.visuallyHidden}>
          Loading flush activity
        </span>
        <div className={styles.skeletonPlot} aria-hidden="true">
          <Skeleton width="6rem" height="var(--text-xs)" />
          <Skeleton
            width="100%"
            height="calc(7 * var(--cg-cell) + 6 * var(--cg-gap))"
            /* --r-sm, not the old --radius-sm alias. Nothing reads it today —
               Skeleton.module.css forces --r-pill with !important, which is the
               right call for a loading state — but this stylesheet derives
               --cg-radius from --r-sm precisely so the grid follows the corner
               scale, and the placeholder should land on the same token if that
               override is ever lifted. */
            radius="var(--r-sm)"
          />
        </div>
        <div className={styles.footer} aria-hidden="true">
          <Skeleton width="14rem" height="var(--text-sm)" />
          <Skeleton width="7rem" height="var(--text-sm)" />
        </div>
      </div>
    );
  }

  // The library returns no weeks only when `today` is an Invalid Date. Drawing
  // a zero-column grid would leave a legend and a "0 flushes" line under an
  // empty box, which reads as "you have never flushed" rather than "we could
  // not work out what day it is".
  if (graph.weeks.length === 0) {
    return (
      <div className={cardClass}>
        <p className={styles.unavailable}>Activity graph unavailable.</p>
      </div>
    );
  }

  const hasFlushes = graph.totalInRange > 0;
  // Not named `window`: this is a render body, and shadowing the global there
  // is a trap for whoever next reaches for `window.matchMedia` in it.
  const windowLabel = windowPhrase(graph.rangeDays);
  const stats = hasFlushes
    ? [
        // The window travels with the total, in the same breath, because this
        // figure sits on a profile beside an all-time count it does not match
        // and cannot be allowed to be read as a second opinion about it.
        `${countPhrase(graph.totalInRange)} ${windowLabel}`,
        `${formatCount(summary.activeDays)} active ${summary.activeDays === 1 ? 'day' : 'days'}`,
        `busiest ${formatCount(graph.maxCount)} in a day`,
      ]
    : [`No flushes ${windowLabel}`];

  return (
    <div className={cardClass}>
      {/* Focusable because it scrolls: a scroll container that is not in the
          tab order can only be panned with a pointer, and on this one that is
          the difference between reading a year of history and reading last
          August. role="img" also prunes the labels and cells below it from the
          accessibility tree, which is the point — aria-hidden on the cells is
          belt and braces for the same outcome. */}
      <div
        ref={scrollerRef}
        className={styles.scroller}
        role="img"
        aria-label={describeGraph(graph, summary)}
        tabIndex={0}
      >
        <div className={styles.plot}>
          <div className={styles.months}>
            {graph.monthLabels.map(({ weekIndex, label }) => (
              <span
                key={`${weekIndex}-${label}`}
                className={styles.month}
                style={{ gridColumnStart: weekIndex + 1 }}
              >
                {label}
              </span>
            ))}
          </div>
          <div className={styles.weekdays}>
            {WEEKDAY_LABELS.map((letter, index) => (
              <span key={index} className={styles.weekday}>
                {letter}
              </span>
            ))}
          </div>
          <div className={styles.cells} aria-hidden="true">
            {graph.weeks.flatMap((week, weekIndex) =>
              week.cells.map((cell, dayIndex) =>
                cell === null ? (
                  // Out of range, not a zero day: blank space, no swatch.
                  <div key={`pad-${weekIndex}-${dayIndex}`} className={styles.pad} />
                ) : (
                  <div
                    key={cell.date}
                    className={`${styles.cell} ${LEVEL_CLASSES[cell.level]}`}
                    title={`${countPhrase(cell.count)} on ${formatDayLabel(cell.date)}`}
                  />
                ),
              ),
            )}
          </div>
        </div>
      </div>

      <div className={styles.footer}>
        <p className={styles.stats}>
          {stats.map((stat, index) => (
            <Fragment key={stat}>
              {/* Inherits the line's colour rather than getting a quiet one of
                  its own: every neutral token dim enough to read as a
                  separator is under 3:1 on the card. */}
              {index > 0 && <span aria-hidden="true">·</span>}
              <span>{stat}</span>
            </Fragment>
          ))}
        </p>

        <p className={styles.legend}>
          <span className={styles.legendRow} aria-hidden="true">
            Less
            <span className={styles.swatches}>
              {LEGEND_BANDS.map((band) => (
                <span
                  key={band.level}
                  className={`${styles.swatch} ${LEVEL_CLASSES[band.level]}`}
                  title={band.label}
                />
              ))}
            </span>
            More
          </span>
          {/* The swatches carry their bands in `title`, which is a pointer-only
              affordance; this is the same key in a form that survives not
              having a pointer, and it is built from the same array so the two
              cannot disagree. */}
          <span className={styles.visuallyHidden}>
            Shade key, lightest to darkest: {LEGEND_BANDS.map((band) => band.label).join(', ')}.
          </span>
        </p>
      </div>
    </div>
  );
}
