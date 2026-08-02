'use client';

import { useEffect } from 'react';
import Link from 'next/link';
import styles from '@/components/Skeleton.module.css';

/**
 * App Router error boundary. Before this existed, any render-time throw fell
 * through to Next's default screen, which is unstyled and offers no way back
 * except a manual reload.
 *
 * The UI shows only the digest, never error.message: the message can carry
 * internals, and it is not something a flusher can act on anyway.
 */
export default function ErrorBoundary({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    // Console only, so the detail is available when debugging without being
    // rendered into the page.
    console.error('Route error boundary caught:', error);
  }, [error]);

  return (
    <div className={styles.statusScreen}>
      <p className={styles.statusEmoji} aria-hidden="true">
        🪠
      </p>
      <h1 className={styles.statusTitle}>Something&rsquo;s clogged</h1>
      <p className={styles.statusBody}>
        This page hit an error on the way to your screen. Nothing you posted was
        lost, and a second attempt usually clears it.
      </p>
      {error.digest && (
        <p className={styles.statusDigest}>Reference: {error.digest}</p>
      )}
      <div className={styles.statusActions}>
        <button type="button" onClick={reset} className={styles.statusButton}>
          Try again
        </button>
        <Link href="/" className={styles.statusLink}>
          Back to the feed
        </Link>
      </div>
    </div>
  );
}
