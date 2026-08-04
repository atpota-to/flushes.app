import { FeedRowSkeleton } from 'im-flushing';

/** One placeholder row: emoji well, handle, text, timestamp. */
export const Single = () => (
  <div style={{ maxWidth: '44rem' }}>
    <FeedRowSkeleton />
  </div>
);

/**
 * How it is actually used — a run of rows standing in for the feed. The
 * shimmer is offset per row in the stylesheet, so a stack reads as one
 * surface loading rather than as six identical blocks.
 */
export const FeedLoading = () => (
  <div style={{ display: 'grid', gap: 'var(--space-3)', maxWidth: '44rem' }}>
    <FeedRowSkeleton />
    <FeedRowSkeleton />
    <FeedRowSkeleton />
    <FeedRowSkeleton />
    <FeedRowSkeleton />
    <FeedRowSkeleton />
  </div>
);
