'use client';

import { useId, useState, type JSX } from 'react';
import { Skeleton } from './Skeleton';
import { toneFor } from '@/lib/emoji-tone';
import styles from './EmojiTrends.module.css';
import type { EmojiTrend } from '@/lib/types/stats';

interface EmojiTrendsProps {
  trends: EmojiTrend[];
  loading?: boolean;
  limit?: number;
}

/** Top movers shown before the disclosure control. */
const DEFAULT_LIMIT = 8;

/**
 * Fewer placeholder rows than the default limit, on purpose: the list grows
 * downwards into its real length rather than reflowing what has already been
 * read, which is the same trade `AchievementGrid` makes with six tiles standing
 * in for the full badge grid.
 */
const SKELETON_ROWS = 5;

/**
 * Every number here arrives as jsonb through `get_flushing_stats()` and
 * `/api/bluesky/stats`, so the `number` in `EmojiTrend` is a claim about the
 * payload rather than something TypeScript checked. A key the SQL stopped
 * emitting arrives as `undefined` and renders "undefined uses"; a count is also
 * never negative, and a negative one would point the arrow the wrong way.
 */
function safeCount(value: number): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
}

/**
 * Collapses `null`, `undefined`, `NaN` and both infinities to one "no baseline"
 * answer. `pctChange` is contractually null when `prevCount` is 0, but the only
 * way that field ever becomes a non-null non-number is a division by that same
 * zero — and the whole point of this component is that such a row reads "new"
 * rather than "Infinity%".
 */
function finiteOrNull(value: number | null | undefined): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/**
 * Pinned to en-US for the same reason the streak and milestone labels are: this
 * string is produced once on the server and again during hydration, and a
 * host-locale `toLocaleString()` can group digits differently between the two,
 * which React reports as a mismatch and throws the markup away.
 */
function formatCount(value: number): string {
  return value.toLocaleString('en-US');
}

function countUnit(value: number): string {
  return value === 1 ? 'use' : 'uses';
}

/**
 * The sign is always drawn. A bare "4" in a column of movements does not say
 * which way it went, and this column is nothing but direction.
 */
function formatSigned(value: number): string {
  if (value > 0) return `+${formatCount(value)}`;
  if (value < 0) return `-${formatCount(Math.abs(value))}`;
  return '±0';
}

/**
 * Rounded to whole percent. `Math.round` yields -0 for anything in (-0.5, 0),
 * which is why the zero case is matched on the rounded value instead of being
 * left to fall through to the negative branch and render "-0%".
 */
function formatPercent(pct: number): string {
  const rounded = Math.round(pct);
  if (rounded > 0) return `+${formatCount(rounded)}%`;
  if (rounded < 0) return `-${formatCount(Math.abs(rounded))}%`;
  return '0%';
}

type Direction = 'up' | 'down' | 'flat';

interface Movement {
  emoji: string;
  count: number;
  prevCount: number;
  change: number;
  direction: Direction;
  /** Percent movement, or null when there was no baseline to move from. */
  percent: number | null;
}

/**
 * Normalise one payload row, or drop it.
 *
 * The two dropped shapes are both "this row cannot say anything": no emoji
 * leaves the row with no identity, and no uses in either window is a row the
 * RPC does not produce (it covers emoji used in at least one of them) but which
 * would otherwise render as a brand-new emoji nobody has used.
 */
function toMovement(trend: EmojiTrend): Movement | null {
  const emoji = typeof trend?.emoji === 'string' ? trend.emoji : '';
  if (!emoji) return null;

  const count = safeCount(trend.count);
  const prevCount = safeCount(trend.prevCount);
  if (count === 0 && prevCount === 0) return null;

  // Recomputed from the two clamped counts rather than read from `trend.delta`.
  // That field is *defined* as `count - prevCount`, so this is not a second
  // opinion about what the delta means — it is the same definition evaluated on
  // the exact numbers this row puts on screen. A payload where the three
  // disagree (a delta the SQL forgot to update, a count clamped here for being
  // negative) would otherwise draw an arrow and a sign that contradict the two
  // figures printed directly beside them, which reads as a rendering bug rather
  // than as bad data.
  const change = count - prevCount;

  // Two independent statements of "no baseline": a zero previous count, and a
  // null percentage. They can only disagree if the SQL is broken, and when they
  // do the honest answer is still "new" — a percentage measured against a zero
  // baseline means nothing.
  const percent = prevCount > 0 ? finiteOrNull(trend.pctChange) : null;

  return {
    emoji,
    count,
    prevCount,
    change,
    direction: change > 0 ? 'up' : change < 0 ? 'down' : 'flat',
    percent,
  };
}

/**
 * The glyphs that carry direction.
 *
 * These are the primary signal, not decoration on top of the colour: printed in
 * greyscale, or read by someone who cannot separate the green from the red, the
 * triangle is the only thing left saying which way the emoji moved. Flat gets
 * the sideways member of the same triangle family so the three states are
 * distinguishable from each other and not just from nothing.
 *
 * The trailing U+FE0E on the flat glyph forces text presentation: U+25B6 is one
 * of the few geometric shapes some platforms render as the colour ▶️ play
 * button, which in a column of small monochrome triangles reads as a control.
 */
const DIRECTION_GLYPH: Record<Direction, string> = {
  up: '▲',
  down: '▼',
  flat: '▶︎',
};

/** Spoken stand-in for the glyph, which is hidden from assistive tech. */
const DIRECTION_WORD: Record<Direction, string> = {
  up: 'up ',
  down: 'down ',
  flat: 'no change, ',
};

const DIRECTION_CLASS: Record<Direction, string> = {
  up: styles.up,
  down: styles.down,
  flat: styles.flat,
};

/** The whole row as one sentence, for the pointer tooltip. */
function describe(movement: Movement): string {
  const uses = `${formatCount(movement.count)} ${countUnit(movement.count)} in the last 30 days`;
  const direction =
    movement.direction === 'flat'
      ? 'no change'
      : `${movement.direction} ${formatCount(Math.abs(movement.change))}`;
  const from = movement.prevCount > 0 ? `from ${formatCount(movement.prevCount)}` : 'from none';
  const pct = movement.percent === null ? 'new' : formatPercent(movement.percent);
  return `${movement.emoji}: ${uses}, ${direction} ${from} (${pct})`;
}

function TrendRow({ movement }: { movement: Movement }): JSX.Element {
  const { emoji, count, prevCount, change, direction, percent } = movement;

  return (
    <li className={styles.row} title={describe(movement)}>
      {/* Deliberately not aria-hidden. Here the emoji is the row's identity,
          not the label of a control, so letting assistive tech announce it by
          its own Unicode name is the correct reading — and hiding it would
          leave the row as a set of numbers about nothing. The button-shaped
          case, where the glyph IS the accessible name, is the one that needs a
          spoken-name map (see EditFlushModal and ReactionBar).

          data-tone is presentation only: it picks one of the six emoji-well
          fills, keyed off the glyph exactly as the stats page's own emoji
          breakdown and the profile's favourites grid key theirs, so a given
          face wears the same colour in all three places. */}
      <span className={styles.emoji} data-tone={toneFor(emoji)}>
        {emoji}
      </span>

      <div className={styles.metric}>
        <span className={styles.headline}>
          <span className={styles.count}>{formatCount(count)}</span>
          <span className={styles.unit}>{countUnit(count)}</span>
        </span>
        {/* The baseline is what makes the interesting rows legible: "+42,700%"
            beside "was 3" is instantly recognisable as one person discovering
            an emoji, and the percentage alone is not. */}
        <span className={styles.baseline}>
          {prevCount > 0 ? `was ${formatCount(prevCount)}` : 'none before'}
        </span>
      </div>

      <div className={`${styles.change} ${DIRECTION_CLASS[direction]}`}>
        <span className={styles.delta}>
          <span className={styles.arrow} aria-hidden="true">
            {DIRECTION_GLYPH[direction]}
          </span>
          <span className={styles.visuallyHidden}>{DIRECTION_WORD[direction]}</span>
          {formatSigned(change)}
        </span>
        {percent === null ? (
          <span className={styles.newPill}>new</span>
        ) : (
          <span className={styles.percent}>{formatPercent(percent)}</span>
        )}
      </div>
    </li>
  );
}

/**
 * Which emoji are on the way up and which are on the way out, over the last 30
 * days against the 30 before.
 *
 * The order is the RPC's — `abs(delta) desc`, biggest movers first — and this
 * component does not re-sort it. Sorting on count here would quietly become a
 * second opinion about what "top movers" means, and the one in SQL is the one
 * the window definition belongs to.
 *
 * No heading is rendered: `/stats` wraps this in its own section with an `<h2>`
 * that states the comparison window, and a second heading inside would break
 * that page's heading order.
 */
export default function EmojiTrends({ trends, loading = false, limit = DEFAULT_LIMIT }: EmojiTrendsProps) {
  const listId = useId();
  const [expanded, setExpanded] = useState(false);

  // `limit` reaches CSS only through how many rows exist, so a bad value is not
  // dangerous — but 0 renders an empty list that looks like a failed fetch, and
  // a fractional one makes `slice` behave differently than the caller wrote.
  const cap =
    typeof limit === 'number' && Number.isFinite(limit) && limit >= 1
      ? Math.floor(limit)
      : DEFAULT_LIMIT;

  if (loading) {
    return (
      <div className={styles.wrap} aria-busy="true">
        {/* The skeleton rows are aria-hidden, so the wait is announced here. */}
        <span role="status" className={styles.visuallyHidden}>
          Loading emoji trends
        </span>
        <ul className={styles.list} aria-hidden="true">
          {Array.from({ length: SKELETON_ROWS }, (_, index) => (
            <li key={index} className={styles.row}>
              {/* Sized to the emoji well it stands in for, so the row does not
                  change height when the real data lands. */}
              <Skeleton width="44px" height="44px" radius="var(--r-pill)" />
              <div className={styles.metric}>
                <Skeleton width="4.5rem" height="1.1rem" />
                <Skeleton width="3.5rem" height="0.8rem" />
              </div>
              <div className={styles.change}>
                <Skeleton width="3.5rem" height="1rem" />
                <Skeleton width="2.75rem" height="0.8rem" />
              </div>
            </li>
          ))}
        </ul>
      </div>
    );
  }

  // Re-guarded because this is one `await res.json()` away from being whatever
  // a failed request left behind; `.map` on a non-array throws and takes the
  // whole stats page down with it.
  const rows = (Array.isArray(trends) ? trends : [])
    .map(toMovement)
    .filter((movement): movement is Movement => movement !== null);

  if (rows.length === 0) {
    return (
      <p className={styles.empty}>
        Nothing has moved yet. Trends need at least one flush in the last 60 days to compare.
      </p>
    );
  }

  const overflow = Math.max(0, rows.length - cap);
  const visible = expanded ? rows : rows.slice(0, cap);

  return (
    <div className={styles.wrap}>
      <ul id={listId} className={styles.list} aria-label="Emoji trends">
        {visible.map((movement, index) => (
          <TrendRow key={`${index}-${movement.emoji}`} movement={movement} />
        ))}
      </ul>

      {overflow > 0 && (
        <button
          type="button"
          className={styles.moreButton}
          aria-expanded={expanded}
          aria-controls={listId}
          onClick={() => setExpanded((open) => !open)}
        >
          {expanded
            ? `Show top ${formatCount(cap)} only`
            : `Show ${formatCount(overflow)} more`}
        </button>
      )}
    </div>
  );
}
