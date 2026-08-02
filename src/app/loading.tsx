import { FeedRowSkeleton, Skeleton } from '@/components/Skeleton';
import styles from '@/components/Skeleton.module.css';

const PLACEHOLDER_ROWS = 6;

/**
 * Route-level loading UI. Deliberately skeletons rather than a spinner: the
 * shape of the feed is known ahead of the data, so the page can hold its
 * layout instead of collapsing to a centred dot and reflowing on arrival.
 */
export default function Loading() {
  return (
    <div className={styles.loadingPage}>
      <p role="status" className={styles.visuallyHidden}>
        Loading flushes
      </p>

      <div className={styles.loadingHeader}>
        <Skeleton width="12rem" height="2rem" radius="6px" />
        <Skeleton width="min(18rem, 80%)" height="1rem" />
      </div>

      <div className={styles.loadingList}>
        {Array.from({ length: PLACEHOLDER_ROWS }, (_, index) => (
          <FeedRowSkeleton key={index} />
        ))}
      </div>
    </div>
  );
}
