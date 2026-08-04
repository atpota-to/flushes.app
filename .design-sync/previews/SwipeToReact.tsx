import type { ReactNode } from 'react';
import { SwipeToReact } from 'im-flushing';

const noop = () => {};

// SwipeToReact renders the feed card but does NOT style it — `className` is
// documented as "classes for the card itself". Without one the rows come out
// as bare text on the page ground, which is the component working and nothing
// like the feed. This is (feed)/page.module.css's own .feedItem, rebuilt from
// the same tokens, minus the staggered entry animation (a screenshot would
// catch it mid-flight).
const CARD_CSS = `
.squish-feed-item {
  --row-pad-y: var(--space-3);
  --row-pad-x: var(--space-4);
  position: relative;
  background-color: var(--panel);
  background-image: var(--sheen);
  border-radius: var(--r-xl);
  padding: var(--row-pad-y) var(--row-pad-x);
  box-shadow: var(--sh-2);
}
`;

const Card = () => <style dangerouslySetInnerHTML={{ __html: CARD_CSS }} />;
const CARD = 'squish-feed-item';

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
    <Card />
    <SwipeToReact className={CARD} onReact={noop} onUnreact={noop}>
      <FlushRow emoji="🚽" handle="wren.bsky.social" text="Third one today. No notes." when="4m" />
    </SwipeToReact>
  </div>
);

/** The viewer already reacted here — swiping again takes it back. */
export const AlreadyReacted = () => (
  <div style={{ maxWidth: '44rem' }}>
    <Card />
    <SwipeToReact className={CARD} onReact={noop} onUnreact={noop} currentEmoji="🧻">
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
    <Card />
    <SwipeToReact className={CARD} onReact={noop} onUnreact={noop} disabled>
      <FlushRow emoji="😌" handle="juniper.bsky.social" text="A quiet, dignified success." when="1h" />
    </SwipeToReact>
  </div>
);

/** Optimistic row — the feed marks it busy while the write is in flight. */
export const Busy = () => (
  <div style={{ maxWidth: '44rem' }}>
    <Card />
    <SwipeToReact className={CARD} onReact={noop} onUnreact={noop} busy>
      <FlushRow emoji="💦" handle="ollie.bsky.social" text="Posting this from the sink." when="now" />
    </SwipeToReact>
  </div>
);

/** A run of rows, which is the only way the spacing between them reads. */
export const AsAFeed = () => (
  <div style={{ display: 'grid', gap: 'var(--space-3)', maxWidth: '44rem' }}>
    <Card />
    <SwipeToReact className={CARD} onReact={noop} onUnreact={noop}>
      <FlushRow emoji="🚽" handle="wren.bsky.social" text="Third one today. No notes." when="4m" />
    </SwipeToReact>
    <SwipeToReact className={CARD} onReact={noop} onUnreact={noop} currentEmoji="🧻">
      <FlushRow emoji="🧻" handle="marlow.bsky.social" text="Ran out. Devastating." when="22m" />
    </SwipeToReact>
    <SwipeToReact className={CARD} onReact={noop} onUnreact={noop}>
      <FlushRow emoji="😌" handle="juniper.bsky.social" text="A quiet, dignified success." when="1h" />
    </SwipeToReact>
  </div>
);
