'use client';

import { useId, useState, type JSX } from 'react';
import { useSoapTap } from '@/lib/useSoapTap';
import { Skeleton } from './Skeleton';
import styles from './AchievementGrid.module.css';
import { toAchievementCards, type Achievement, type AchievementCard } from '@/lib/achievements';

interface AchievementGridProps {
  achievements: Achievement[];
  loading?: boolean;
}

/** How many placeholder tiles stand in while the stats request is out. Six is
 *  roughly a full first screen of the grid, so the swap to the real cards —
 *  nineteen of them once the ladders are stacked — grows the section downwards
 *  rather than reflowing what is already read. */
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
 * The rungs of a ladder, as a row of pips.
 *
 * The whole reason a stack is allowed to hide six tiles: the pips are where the
 * ones below the face go. Four filled of seven says "you have passed four of
 * these" at a glance, which is what six near-identical tiles all reading "1,054
 * flushes" were spending a third of the grid to say.
 *
 * Hidden from assistive technology and replaced by a sentence in the card's own
 * summary — a screen reader meeting seven unlabelled dots learns nothing, and
 * "4 of 7 unlocked" is both shorter and more precise than anything the dots
 * could be given individually.
 */
function TierPips({ total, reached }: { total: number; reached: number }): JSX.Element {
  return (
    <span className={styles.pips} aria-hidden="true">
      {Array.from({ length: total }, (_, index) => (
        <span
          key={index}
          className={index < reached ? `${styles.pip} ${styles.pipOn}` : styles.pip}
        />
      ))}
    </span>
  );
}

/**
 * One card: a whole ladder folded onto the rung its holder is standing on, or a
 * single badge that has no ladder.
 *
 * The face is the highest rung reached, and the progress bar belongs to the
 * next one up — so a card carries both halves of the story at once. The flat
 * grid could not: it put "you reached Porcelain Legend" under Unlocked and "you
 * are 42% of the way to Sewer Dragon" under Locked, several rows apart, and
 * left the reader to notice they were the same ladder.
 *
 * Locked and unlocked are still told apart four ways — the word in the pill,
 * the glyph beside it, the recessed fill, and the presence of a progress bar —
 * because the fifth way, the dimming, is the one a reader with low vision or a
 * monochrome display is least likely to perceive.
 */
function AchievementCardTile({
  card,
  nameId,
}: {
  card: AchievementCard;
  nameId: string;
}): JSX.Element {
  const { face, tiers, reached, next } = card;
  const started = reached > 0;
  const laddered = tiers.length > 1;

  // The bar tracks the rung being climbed towards. A finished ladder has none,
  // and neither does an unlocked standalone badge — in both cases there is
  // nothing left to draw and the detail line carries the result instead.
  const pct = next ? percent(next.progress) : 100;

  // A card is a card the size of a button and there is nothing behind it. Ones
  // with something earned get a bigger burst than the rest. See lib/useSoapTap.
  const soap = useSoapTap(started ? 9 : 4);

  const title = laddered
    ? `${face.name}: ${face.description} — ${reached} of ${tiers.length} unlocked`
    : `${face.name}: ${face.description}`;

  return (
    <li
      className={started ? styles.tile : `${styles.tile} ${styles.locked}`}
      title={title}
      onPointerDown={soap}
    >
      <div className={styles.tileHead}>
        <span className={styles.tileEmoji} aria-hidden="true">
          {face.emoji}
        </span>
        <span className={started ? `${styles.status} ${styles.statusUnlocked}` : styles.status}>
          <span aria-hidden="true">{started ? '✓' : '🔒'}</span>
          {/* A part-climbed ladder is neither "Unlocked" nor "Locked" — it is
              four of seven, and the pill is the one place with room to say so
              without a second line. */}
          {laddered && started ? `${reached} of ${tiers.length}` : started ? 'Unlocked' : 'Locked'}
        </span>
      </div>

      <p id={nameId} className={styles.name}>
        {face.name}
      </p>
      <p className={styles.description}>{face.description}</p>

      {laddered && <TierPips total={tiers.length} reached={reached} />}

      {/* A bare coloured div carries nothing to a screen reader. The role makes
          it a progress bar, and aria-valuetext replaces the bare "62%" the
          percentage would otherwise be announced as with the name of the rung
          being climbed and how far along it is. */}
      {next && (
        <div
          className={styles.track}
          role="progressbar"
          aria-labelledby={nameId}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={pct}
          aria-valuetext={
            laddered ? `Next, ${next.name}: ${next.detail}` : next.detail
          }
        >
          <div className={styles.fill} style={{ width: `${pct}%` }} />
        </div>
      )}

      {/* The figures, and only the figures.
          This was one sentence — "Next: Frequent Flusher — 136 / 250 flushes" —
          which is forty-two characters into a tile a hundred and twenty pixels
          wide, so it wrapped to three bold lines and became the loudest thing
          on a card whose subject is the badge at the top. The count goes back to
          what it was before ladders were stacked, and the name of the rung
          ahead moves to the quiet line below.
          Hidden from AT whenever the bar above is already saying it, so a
          reader that meets both does not hear it twice. */}
      <p className={styles.detail} aria-hidden={next ? true : undefined}>
        {next ? next.detail : face.detail}
      </p>

      {/* Where the rung ahead is named, in the smallest type on the card.
          Naming it is worth keeping — "136 / 250" does not say what is at 250,
          and the whole argument for stacking was that one card can carry both
          where you are and where you are going. What it is not worth is
          competing with the badge for the eye, so this is --text-xs at --ink-3
          and reads as a footnote. */}
      {next && laddered && started && (
        <p className={styles.nextUp} aria-hidden="true">
          Next: {next.name}
        </p>
      )}

      {/* The whole card in one line, for assistive technology only. The pips
          are decorative and the pill is a fragment; this is the sentence that
          replaces them. */}
      {laddered && (
        <span className={styles.visuallyHidden}>
          {reached} of {tiers.length} unlocked in this group.
        </span>
      )}
    </li>
  );
}

/**
 * One group's worth of cards, any beyond nine folded away.
 *
 * Nine is three rows in the desktop main column. It mattered more before the
 * ladders were stacked — nineteen cards rather than forty-nine means the fold
 * now catches only the larger of the two groups — and it stays because the
 * unlocked side still runs past it for an established account, and because a
 * section that grows past a screen without asking is the thing the fold exists
 * to prevent.
 *
 * The card that opens the rest spans the row rather than taking a cell — see
 * `.moreTile`, where the reasoning is a layout one.
 *
 * Everything is always rendered when expanded — no windowing, no lazy mount.
 * This much static markup is nothing, and the alternative costs a scroll
 * listener and the browser's own find-in-page.
 */
const COLLAPSED_TILES = 9;

function AchievementList({
  items,
  baseId,
  groupLabel,
}: {
  items: AchievementCard[];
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
      {visible.map((card) => (
        <AchievementCardTile
          key={card.id}
          card={card}
          nameId={`${baseId}-${card.id}`}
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
   * Cards, not badges, from here down.
   *
   * The partition moves with them: a ladder is "unlocked" once any rung of it
   * is, which is the only reading that keeps a card whole. Splitting a ladder
   * across the two headings would put Porcelain Legend under Unlocked and Sewer
   * Dragon under Locked and undo the thing stacking is for.
   *
   * The count above still counts badges rather than cards. Nineteen cards is
   * how the grid is arranged; forty-nine badges is what somebody has actually
   * earned, and the pips on each card are what reconciles the two.
   */
  const cards = toAchievementCards(list);
  const unlocked = cards.filter((card) => card.reached > 0);
  const locked = cards.filter((card) => card.reached === 0);
  const unlockedBadges = list.filter((achievement) => achievement.unlocked).length;

  return (
    <section className={styles.section}>
      <div className={styles.header}>
        <h2 className={styles.heading}>Achievements</h2>
        {/* Every badge in the list is completable, so this denominator is a
            target somebody can actually reach. Keeping it that way is what the
            "one account clears the whole list" test in achievements.test.ts is
            for. */}
        {list.length > 0 && (
          <p className={styles.count}>
            {unlockedBadges} of {list.length} unlocked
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
        </>
      )}
    </section>
  );
}
