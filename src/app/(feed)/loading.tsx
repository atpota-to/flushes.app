import HomeSkeleton from '@/components/HomeSkeleton';

/**
 * Loading UI for the feed route, and only the feed route.
 *
 * Deliberately skeletons rather than a spinner: the shape of the feed is known
 * ahead of the data, so the page can hold its layout instead of collapsing to
 * a centred dot and reflowing on arrival.
 *
 * The (feed) group is what scopes it. This file used to sit at app/loading.tsx,
 * which is the boundary for the ROOT segment — every route in the app, not just
 * this one — so tapping Sign in flashed a feed-shaped skeleton on the way to
 * the login form, and About and Stats did the same. A route group does not
 * appear in the URL, so the page is still served at /.
 */
export default function Loading() {
  return <HomeSkeleton />;
}
