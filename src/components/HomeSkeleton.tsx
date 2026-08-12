import type { JSX } from 'react';
import { FeedRowSkeleton, Skeleton } from './Skeleton';
import styles from './Skeleton.module.css';

const PLACEHOLDER_ROWS = 6;

/**
 * The home page with its content not yet in it.
 *
 * Every block here is the size and shape of the thing that lands on top of it
 * — masthead, compose pill, feed header, six feed rows — held to the same
 * 44rem column the real page uses. That is the whole point: the swap should
 * look like the page filling in, not like one screen being replaced by
 * another.
 *
 * Shared by the route-level loading UI and by the OAuth callback, which shows
 * it while the session is being established rather than putting a "Processing
 * login..." screen in the way of somebody who is already on their way home.
 */
export default function HomeSkeleton({
  label = 'Loading flushes',
}: {
  label?: string;
}): JSX.Element {
  return (
    <div className={styles.loadingPage}>
      <p role="status" className={styles.visuallyHidden}>
        {label}
      </p>

      {/* Tagline, description, credit chip — the masthead's three lines. */}
      <div className={styles.loadingHeader}>
        <Skeleton width="min(24rem, 92%)" height="1.9rem" />
        <Skeleton width="min(17rem, 78%)" height="1.1rem" />
        <Skeleton width="min(14rem, 64%)" height="1.7rem" />
      </div>

      {/* The compose pill / signed-out prompt slot. */}
      <Skeleton className={styles.loadingComposer} height="52px" />

      <div className={styles.loadingFeedHeader}>
        <Skeleton width="9rem" height="1.5rem" />
        <Skeleton width="4rem" height="1rem" />
      </div>

      <div className={styles.loadingList}>
        {Array.from({ length: PLACEHOLDER_ROWS }, (_, index) => (
          <FeedRowSkeleton key={index} />
        ))}
      </div>
    </div>
  );
}
