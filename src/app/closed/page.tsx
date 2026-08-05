import type { Metadata } from 'next';
import Entrance from '@/components/Entrance';

/**
 * Where every page goes while the site is shut.
 *
 * `middleware.ts` rewrites here, so this is what a visitor's browser actually
 * receives — no feed, no profiles, nothing but the door and whatever is taped
 * to it. The door reads its own face and its sign from the same record that
 * closed the site.
 *
 * The navigation bar and footer come from the root layout and are still in the
 * markup underneath. That is a deliberate limit rather than an oversight:
 * opting out of a root layout means a second one, and a second root layout
 * means two copies of the theme script, the fonts and the tile wall. The thing
 * worth keeping off the wire is the content, and the content is not here.
 */

export const metadata: Metadata = {
  title: 'Back shortly · Flushes',
  robots: { index: false, follow: false },
};

/* Nothing on this page depends on the request, and the door fetches its own
   settings client-side, so it can be a static file the CDN hands out. */
export const dynamic = 'force-static';

export default function ClosedPage() {
  return <Entrance standalone />;
}
