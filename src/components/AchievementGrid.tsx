'use client';

import { useId, useState } from 'react';
import { useSoapTap } from '@/lib/useSoapTap';
import { Skeleton } from './Skeleton';
import styles from './AchievementGrid.module.css';
import type { Achievement } from '@/lib/achievements';

interface AchievementGridProps {
  achievements: Achievement[];
  loading?: boolean;
}

/** How many placeholder tiles stand in while the stats request is out. Six is
 *  roughly a full first screen of the grid, so the swap to the real badges —
 *  fifty of them, most of them locked for most people — grows the section
 *  downwards rather than reflowing what is already read. */
const SKELETON_TILES = 6;

/**
 * `progress` becomes a CSS width, which is the one place a bad number stops
 * being cosmetic: a value above 1 paints a fill past the end of its track and
 * a negative one is dropped, leaving a bar that reads as 0%. `computeAchievements`
 * already clamps to 0..1 — this is the same guarantee re-stated at the point
 * where the number turns into CSS, which is the only point where it matters.
 */
function percent(progress: number): number {
  if (!Number.isFinite(progress) || progress <= 0) return 0;
  if (progress >= 1) return 100;
  return Math.round(progress * 100);
}

/**
 * One badge.
 *
 * Locked and unlocked are told apart four ways — the word in the pill, the
 * glyph beside it, the dashed border, and the presence of the progress bar —
 * because the fifth way, the dimming, is the one a reader with low vision or a
 * monochrome display is least likely to perceive.
 */
function AchievementTile({
  achievement,
  nameId,
}: {
  achievement: Achievement;
  nameId: string;
}): JSX.Element {
  const { name, description, emoji, detail, unlocked, progress } = achievement;
  const pct = percent(progress);
  // A badge is a card the size of a button and there is nothing behind it.
  // Unlocked ones get a bigger burst than the rest — the tile somebody earned
  // is the one worth answering loudest. See lib/useSoapTap.
  const soap = useSoapTap(unlocked ? 9 : 4);

  return (
    <li
      className={unlocked ? styles.tile : `${styles.tile} ${styles.locked}`}
      title={`${name}: ${description}`}
      onPointerDown={soap}
    >
      <div className={styles.tileHead}>
        <span className={styles.tileEmoji} aria-hidden="true">
          {emoji}
        </span>
        <span className={unlocked ? `${styles.status} ${styles.statusUnlocked}` : styles.status}>
          <span aria-hidden="true">{unlocked ? '✓' : '🔒'}</span>
          {unlocked ? 'Unlocked' : 'Locked'}
        </span>
      </div>

      <p id={nameId} className={styles.name}>
        {name}
      </p>
      <p className={styles.description}>{description}</p>

      {/* A bare coloured div carries nothing to a screen reader. The role makes
          it a progress bar, and aria-valuetext replaces the bare "62%" the
          percentage would otherwise be announced as with the same "62 / 100
          flushes" a sighted reader gets. */}
      {!unlocked && (
        <div
          className={styles.track}
          role="progressbar"
          aria-labelledby={nameId}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={pct}
          aria-valuetext={detail}
        >
          <div className={styles.fill} style={{ width: `${pct}%` }} />
        </div>
      )}

      {/* Hidden from AT on locked badges only: there it is the bar's
          aria-valuetext verbatim, and a reader that meets both hears the same
          progress twice in a row. On an unlocked badge nothing else carries
          the count. */}
      <p className={styles.detail} aria-hidden={unlocked ? undefined : true}>
        {detail}
      </p>
    </li>
  );
}

/**
 * One group's worth of badges, most of them usually folded away.
 *
 * Nine, which is three rows in the desktop main column and enough of a sample
 * to show what a group holds without the fifty-badge grid becoming the whole
 * page. The card that opens the rest spans the row rather than taking a cell —
 * see `.moreTile`, where the reasoning is a layout one.
 *
 * The whole list is always rendered when expanded — no windowing, no lazy
 * mount. Fifty tiles of static markup is nothing, and the alternative costs a
 * scroll listener and the browser's own find-in-page.
 */
const COLLAPSED_TILES = 9;

function AchievementList({
  items,
  baseId,
  groupLabel,
}: {
  items: Achievement[];
  baseId: string;
  /** "unlocked" or "locked" — goes into the card's accessible name, which is
   *  otherwise identical between the two grids on the page. */
  groupLabel: string;
}): JSX.Element {
  const [expanded, setExpanded] = useState(false);
  const listId = `${baseId}-${groupLabel}-list`;

  // Folding away a single tile is worse than showing it: the card costs a cell
  // of its own, so the collapsed grid would be the same size as the open one
  // and the press would gain the reader nothing.
  const foldable = items.length > COLLAPSED_TILES + 1;
  const visible = foldable && !expanded ? items.slice(0, COLLAPSED_TILES) : items;
  const folded = items.length - visible.length;

  // A card is a card, and the tiles beside it answer a press with bubbles.
  // This one does something, so it gets the smaller burst — the flourish is
  // not the point of it.
  const soap = useSoapTap(5);

  return (
    <ul className={styles.grid} id={listId}>
      {visible.map((achievement) => (
        <AchievementTile
          key={achievement.id}
          achievement={achievement}
          nameId={`${baseId}-${achievement.id}`}
        />
      ))}

      {foldable && (
        <li className={styles.moreTile}>
          <button
            type="button"
            className={styles.moreButton}
            aria-expanded={expanded}
            aria-controls={listId}
            onPointerDown={soap}
            onClick={() => setExpanded((open) => !open)}
          >
            <span className={styles.moreCount} aria-hidden="true">
              {expanded ? '−' : `+${folded}`}
            </span>
            {/* The visible label is the short one; the spoken name says which
                of the two grids this card belongs to, since "Show all" twice
                on one page tells a screen reader reader nothing about where
                either one goes. */}
            <span className={styles.moreLabel} aria-hidden="true">
              {expanded ? 'Show fewer' : 'Show all'}
            </span>
            <span className={styles.visuallyHidden}>
              {expanded
                ? `Show fewer ${groupLabel} achievements`
                : `Show all ${items.length} ${groupLabel} achievements`}
            </span>
          </button>
        </li>
      )}
    </ul>
  );
}

/**
 * The badge grid.
 *
 * The list is `computeAchievements`' output and this component does not
 * recompute, re-derive or re-sort it. The single thing it does to the order is
 * a stable partition — unlocked before locked, source order preserved inside
 * each group — so earned badges are not scattered through unearned ones.
 * Sorting on anything else (progress, name, "closest to unlocking") would
 * quietly become a second opinion about what the list means, and the one in
 * `achievements.ts` is the one that is tested.
 *
 * Locked badges are dimmed but stay fully readable: their description, their
 * progress bar and their "62 / 100 flushes" line are the only place the app
 * ever says what a badge actually wants, so a locked badge that cannot be read
 * is just decoration.
 */
export default function AchievementGrid({ achievements, loading = false }: AchievementGridProps) {
  const baseId = useId();

  if (loading) {
    return (
      <section className={styles.section} aria-busy="true">
        <div className={styles.header}>
          <h2 className={styles.heading}>Achievements</h2>
        </div>
        <span role="status" className={styles.visuallyHidden}>
          Loading achievements
        </span>
        <ul className={styles.grid} aria-hidden="true">
          {Array.from({ length: SKELETON_TILES }, (_, index) => (
            <li key={index} className={styles.tile}>
              {/* Sized and shaped as the real .tileEmoji well: 36px, --r-pill.
                  It was 2rem/--radius-sm, which is the old radius alias and 4px
                  short in both directions, so the badge face jumped as soon as
                  the data landed.

                  36px is the single-value compromise: .tileEmoji steps to 44px
                  from the 480px breakpoint up, and Skeleton takes its size as
                  an inline style, which no media query in this stylesheet can
                  override. Under-sizing is the better half of that trade — the
                  tile is a grid cell whose height is set by the text below, so
                  a small face settles outward rather than reflowing the row. */}
              <Skeleton width="36px" height="36px" radius="var(--r-pill)" />
              <Skeleton width="60%" height="1rem" />
              <Skeleton width="85%" height="0.85rem" />
              {/* 10px is .track's own height; 0.5rem was 2px short and the bar
                  grew when the data arrived. */}
              <Skeleton width="100%" height="10px" radius="var(--r-pill)" />
            </li>
          ))}
        </ul>
      </section>
    );
  }

  // Re-guarded because this is one `await res.json()` away from being whatever
  // a failed request left behind; `.filter` on a non-array throws and takes the
  // whole profile page down with it.
  const list = Array.isArray(achievements) ? achievements : [];

  /**
   * Flair is pulled out before anything is counted, and the counting is why.
   *
   * "32 of 50 unlocked" was a target nobody could ever reach: One True Emoji
   * and Fickle are opposite ends of one measurement, so at most one of them can
   * be true and 50 of 50 is arithmetically closed. Counting only the completable
   * set makes the number an honest one again — every badge in it can be had by
   * somebody willing to keep flushing.
   *
   * The flair still shows, below, with its own count and no denominator. There
   * is nothing to be "of": a leap day and a stranger's timing are not a
   * checklist.
   */
  const earnable = list.filter((achievement) => achievement.category !== 'flair');
  const flair = list.filter((achievement) => achievement.category === 'flair');

  const unlocked = earnable.filter((achievement) => achievement.unlocked);
  const locked = earnable.filter((achievement) => !achievement.unlocked);
  const flairFound = flair.filter((achievement) => achievement.unlocked).length;

  return (
    <section className={styles.section}>
      <div className={styles.header}>
        <h2 className={styles.heading}>Achievements</h2>
        {earnable.length > 0 && (
          <p className={styles.count}>
            {unlocked.length} of {earnable.length} unlocked
          </p>
        )}
      </div>

      {list.length === 0 ? (
        <p className={styles.empty}>No badges yet. They turn up as soon as there are flushes to count.</p>
      ) : (
        <>
          {unlocked.length > 0 ? (
            <>
              <h3 className={styles.groupHeading}>Unlocked</h3>
              <AchievementList items={unlocked} baseId={baseId} groupLabel="unlocked" />
            </>
          ) : (
            <p className={styles.empty}>Nothing unlocked yet. The first flush takes care of that one.</p>
          )}

          {locked.length > 0 && (
            <>
              <h3 className={styles.groupHeading}>Locked</h3>
              <AchievementList items={locked} baseId={baseId} groupLabel="locked" />
            </>
          )}

          {flair.length > 0 && (
            <>
              <div className={styles.groupHead}>
                <h3 className={styles.groupHeading}>Flair</h3>
                {/* A count with no denominator, on purpose. These are not a set
                    to finish — two of them exclude each other outright — so a
                    "3 of 9" would be inviting somebody to chase a number that
                    stops before it gets there. */}
                <p className={styles.groupCount}>
                  {flairFound === 1 ? '1 found' : `${flairFound} found`}
                </p>
              </div>
              <p className={styles.groupNote}>
                Not a checklist. These turn up — some depend on other people, some on
                the date, and a couple rule each other out.
              </p>
              <AchievementList items={flair} baseId={baseId} groupLabel="flair" />
            </>
          )}
        </>
      )}
    </section>
  );
}
