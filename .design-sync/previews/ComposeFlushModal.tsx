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

/**
 * `checkBeforePost` returning a string blocks the post and shows it. The rate
 * limit lives on the page rather than in here, because it is derived from the
 * feed the page holds.
 */
export const RateLimited = () => (
  <ComposeFlushModal
    isOpen
    onClose={noop}
    onPost={onPost}
    checkBeforePost={() => 'One flush every couple of minutes, please.'}
  />
);

/**
 * Closed renders nothing — the state a page sits in most of the time. An
 * empty cell is the component working.
 */
export const Closed = () => (
  <ComposeFlushModal isOpen={false} onClose={noop} onPost={onPost} />
);
