import type { ReactNode } from 'react';
import { Skeleton } from 'im-flushing';

// --skeleton is a pale fill meant for a white panel, which is where every
// loading surface in this app puts it. On the page ground (--sky-soft) it is
// very nearly invisible — correct, and useless as a preview. So each cell
// sits on the panel it would really sit on.
const Panel = ({ children }: { children: ReactNode }) => (
  <div
    style={{
      maxWidth: 440,
      padding: 'var(--space-4)',
      borderRadius: 'var(--r-lg)',
      background: 'var(--panel, #fff)',
      boxShadow: '0 6px 0 var(--shadow-tint)',
    }}
  >
    {children}
  </div>
);

// Sizing is inline style by design — callers need arbitrary dimensions, and
// only the paint and the shimmer live in the stylesheet. So the useful story
// set is "the shapes callers actually ask for", not a prop sweep.

/** The default: a full-width line at text height. */
export const Default = () => (
  <Panel>
    <Skeleton />
  </Panel>
);

/** The shapes a loading feed row is built from, stacked as they appear. */
export const TextLines = () => (
  <Panel>
    <div style={{ display: 'grid', gap: 'var(--space-2)' }}>
      <Skeleton width="40%" />
      <Skeleton />
      <Skeleton width="85%" />
      <Skeleton width="60%" />
    </div>
  </Panel>
);

/** An avatar well and a heading beside it — radius carrying the whole shape. */
export const Avatar = () => (
  <Panel>
    <div style={{ display: 'flex', gap: 'var(--space-3)', alignItems: 'center' }}>
      <Skeleton width="44px" height="44px" radius="999px" />
      <div style={{ display: 'grid', gap: 'var(--space-2)', flex: 1 }}>
        <Skeleton width="55%" />
        <Skeleton width="30%" height="0.75rem" />
      </div>
    </div>
  </Panel>
);

/** A block standing in for a whole panel. */
export const Block = () => (
  <Panel>
    <Skeleton width="100%" height="140px" radius="var(--r-md)" />
  </Panel>
);
