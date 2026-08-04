import type { ReactNode } from 'react';
import { SwipeToReact } from 'im-flushing';

const noop = () => {};

// SwipeToReact renders the feed card itself and puts the gesture on it, so a
// story is "a row, wrapped" — the children are what the feed puts inside.
const Row = ({ children }: { children: ReactNode }) => (
  <div style={{ display: 'flex', gap: 'var(--space-3)', alignItems: 'baseline' }}>{children}</div>
);

const FlushRow = ({ emoji, handle, text, when }: {
  emoji: string; handle: string; text: string; when: string;
}) => (
  <Row>
    <span style={{ fontSize: 22, lineHeight: 1 }}>{emoji}</span>
    <div style={{ flex: 1, minWidth: 0 }}>
      <div style={{ font: '700 14px var(--font-round)', color: 'var(--ink)' }}>@{handle}</div>
      <div style={{ font: '500 15px var(--font-round)', color: 'var(--ink-2)' }}>{text}</div>
    </div>
    <time style={{ font: '600 12px var(--font-round)', color: 'var(--ink-3)' }}>{when}</time>
  </Row>
);

/** A feed row with the gesture live on it. Swiping right picks a reaction. */
export const Swipeable = () => (
  <div style={{ maxWidth: '44rem' }}>
    <SwipeToReact onReact={noop} onUnreact={noop}>
      <FlushRow emoji="🚽" handle="wren.bsky.social" text="Third one today. No notes." when="4m" />
    </SwipeToReact>
  </div>
);

/** The viewer already reacted here — swiping again takes it back. */
export const AlreadyReacted = () => (
  <div style={{ maxWidth: '44rem' }}>
    <SwipeToReact onReact={noop} onUnreact={noop} currentEmoji="🧻">
      <FlushRow emoji="🧻" handle="marlow.bsky.social" text="Ran out. Devastating." when="22m" />
    </SwipeToReact>
  </div>
);

/**
 * Inert — no session, or a row whose record does not exist yet. Deliberately
 * not merely uncommitted: a signed-out visitor never drags a row into a login
 * prompt they did not ask for.
 */
export const Disabled = () => (
  <div style={{ maxWidth: '44rem' }}>
    <SwipeToReact onReact={noop} onUnreact={noop} disabled>
      <FlushRow emoji="😌" handle="juniper.bsky.social" text="A quiet, dignified success." when="1h" />
    </SwipeToReact>
  </div>
);

/** Optimistic row — the feed marks it busy while the write is in flight. */
export const Busy = () => (
  <div style={{ maxWidth: '44rem' }}>
    <SwipeToReact onReact={noop} onUnreact={noop} busy>
      <FlushRow emoji="💦" handle="ollie.bsky.social" text="Posting this from the sink." when="now" />
    </SwipeToReact>
  </div>
);

/** A run of rows, which is the only way the spacing between them reads. */
export const AsAFeed = () => (
  <div style={{ display: 'grid', gap: 'var(--space-3)', maxWidth: '44rem' }}>
    <SwipeToReact onReact={noop} onUnreact={noop}>
      <FlushRow emoji="🚽" handle="wren.bsky.social" text="Third one today. No notes." when="4m" />
    </SwipeToReact>
    <SwipeToReact onReact={noop} onUnreact={noop} currentEmoji="🧻">
      <FlushRow emoji="🧻" handle="marlow.bsky.social" text="Ran out. Devastating." when="22m" />
    </SwipeToReact>
    <SwipeToReact onReact={noop} onUnreact={noop}>
      <FlushRow emoji="😌" handle="juniper.bsky.social" text="A quiet, dignified success." when="1h" />
    </SwipeToReact>
  </div>
);
