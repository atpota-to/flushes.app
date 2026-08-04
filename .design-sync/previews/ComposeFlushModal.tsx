import { ComposeFlushModal } from 'im-flushing';

const onPost = async () => {};
const noop = () => {};

/**
 * The composer, open. It is a <dialog> rendered through a portal, so the card
 * shows the whole sheet rather than a box inside the grid — which is why this
 * component carries a `cardMode: single` override in the config.
 */
export const Open = () => (
  <ComposeFlushModal isOpen onClose={noop} onPost={onPost} />
);

// `checkBeforePost` has no story here on purpose: it only fires on submit, so
// at rest it renders pixel-identical to Open. See NOTES.md.

/**
 * Closed renders nothing — the state a page sits in most of the time. An
 * empty cell is the component working.
 */
export const Closed = () => (
  <ComposeFlushModal isOpen={false} onClose={noop} onPost={onPost} />
);
