import type { Metadata } from 'next';
import Link from 'next/link';
import styles from '@/components/Skeleton.module.css';

export const metadata: Metadata = {
  title: 'Page not found · Flushes',
};

export default function NotFound() {
  return (
    <div className={styles.statusScreen}>
      <p className={styles.statusEmoji} aria-hidden="true">
        🚽
      </p>
      <h1 className={styles.statusTitle}>This stall is empty</h1>
      <p className={styles.statusBody}>
        There&rsquo;s nothing at that address. The link may be mistyped, or the
        flush it pointed at may have been deleted by its author.
      </p>
      <div className={styles.statusActions}>
        <Link href="/" className={styles.statusLink}>
          Back to the feed
        </Link>
      </div>
    </div>
  );
}
