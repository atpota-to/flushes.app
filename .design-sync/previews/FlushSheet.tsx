import { FlushSheet } from 'im-flushing';

const noop = () => {};

const FLUSH = {
  emoji: '🚽',
  author: 'wren.bsky.social',
  text: 'Third one today. No notes.',
  timestamp: '4m',
};

/**
 * The sheet a feed row opens into: the row restated at the top, with whatever
 * the page wants below it. A <dialog> through a portal, hence `cardMode:
 * single` in the config.
 */
export const Open = () => (
  <FlushSheet isOpen onClose={noop} flush={FLUSH}>
    <p style={{ font: '500 15px var(--font-round)', color: 'var(--ink-2)', margin: 0 }}>
      The engagement drawer goes here — whichever page opened the sheet wires it up.
    </p>
  </FlushSheet>
);

/** "You" is what a record this tab just wrote is called, rather than a handle. */
export const YourOwnFlush = () => (
  <FlushSheet
    isOpen
    onClose={noop}
    flush={{ ...FLUSH, author: 'You', emoji: '😌', text: 'A quiet, dignified success.', timestamp: 'now' }}
  >
    <p style={{ font: '500 15px var(--font-round)', color: 'var(--ink-2)', margin: 0 }}>
      Nothing has landed on this one yet.
    </p>
  </FlushSheet>
);

/** Closed renders nothing. */
export const Closed = () => (
  <FlushSheet isOpen={false} onClose={noop} flush={FLUSH}>
    <span />
  </FlushSheet>
);
