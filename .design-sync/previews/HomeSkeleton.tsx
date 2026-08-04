import { HomeSkeleton } from 'im-flushing';

/**
 * The home page with its content not yet in it — masthead, compose pill, feed
 * header and six rows, all held to the same 44rem column the real page uses.
 * The point is that the swap looks like the page filling in rather than one
 * screen replacing another, so this is shown whole rather than in pieces.
 */
export const Loading = () => <HomeSkeleton />;
