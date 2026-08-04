import { StatCardSkeleton } from 'im-flushing';

/** One stat card, unloaded. */
export const Single = () => (
  <div style={{ maxWidth: 320 }}>
    <StatCardSkeleton />
  </div>
);

/** The /stats grid before its numbers arrive. */
export const StatsGrid = () => (
  <div
    style={{
      display: 'grid',
      gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))',
      gap: 'var(--space-3)',
      maxWidth: '44rem',
    }}
  >
    <StatCardSkeleton />
    <StatCardSkeleton />
    <StatCardSkeleton />
    <StatCardSkeleton />
  </div>
);
