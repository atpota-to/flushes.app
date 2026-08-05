'use client';

import { useId } from 'react';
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

function AchievementList({
  items,
  baseId,
}: {
  items: Achievement[];
  baseId: string;
}): JSX.Element {
  return (
    <ul className={styles.grid}>
      {items.map((achievement) => (
        <AchievementTile
          key={achievement.id}
          achievement={achievement}
          nameId={`${baseId}-${achievement.id}`}
        />
      ))}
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
  const unlocked = list.filter((achievement) => achievement.unlocked);
  const locked = list.filter((achievement) => !achievement.unlocked);

  return (
    <section className={styles.section}>
      <div className={styles.header}>
        <h2 className={styles.heading}>Achievements</h2>
        {list.length > 0 && (
          <p className={styles.count}>
            {unlocked.length} of {list.length} unlocked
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
              <AchievementList items={unlocked} baseId={baseId} />
            </>
          ) : (
            <p className={styles.empty}>Nothing unlocked yet. The first flush takes care of that one.</p>
          )}

          {locked.length > 0 && (
            <>
              <h3 className={styles.groupHeading}>Locked</h3>
              <AchievementList items={locked} baseId={baseId} />
            </>
          )}
        </>
      )}
    </section>
  );
}
