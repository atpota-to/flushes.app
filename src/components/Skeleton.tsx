import type { JSX } from 'react';
import styles from './Skeleton.module.css';

/**
 * A single shimmering placeholder block.
 *
 * Sizing is passed as inline style rather than as classes because callers need
 * arbitrary dimensions; only the paint and the animation are in the stylesheet.
 * Always aria-hidden: the surrounding view is responsible for announcing that
 * something is loading.
 */
export function Skeleton({
  width = '100%',
  height = '1rem',
  radius = '4px',
  className,
}: {
  width?: string;
  height?: string;
  radius?: string;
  className?: string;
}): JSX.Element {
  return (
    <span
      aria-hidden="true"
      className={className ? `${styles.skeleton} ${className}` : styles.skeleton}
      style={{ width, height, borderRadius: radius }}
    />
  );
}

/** Placeholder shaped like one row of the feed: emoji, handle, text, timestamp.
 *  `filling` puts the rising water on the card — see the module. */
export function FeedRowSkeleton(): JSX.Element {
  return (
    <div className={`${styles.feedRow} ${styles.filling}`} aria-hidden="true">
      <div className={styles.feedRowLeft}>
        <Skeleton width="1.75rem" height="1.75rem" radius="50%" />
        <Skeleton width="7rem" height="0.9rem" />
        <Skeleton width="9rem" height="0.9rem" />
      </div>
      <Skeleton width="3rem" height="0.8rem" />
    </div>
  );
}

/** Placeholder shaped like a stats tile: a big number over a label. */
export function StatCardSkeleton(): JSX.Element {
  return (
    <div className={`${styles.statCard} ${styles.filling}`} aria-hidden="true">
      <Skeleton width="4.5rem" height="2.25rem" className={styles.statCardValue} />
      <Skeleton width="7rem" height="1rem" className={styles.statCardLabel} />
    </div>
  );
}
