/**
 * Metadata for `/profile/[handle]`, and nothing else.
 *
 * `page.tsx` is a client component — it owns the OAuth session, the PDS crawl
 * and every interactive control on the page — and a client component cannot
 * export `generateMetadata`. So the title, the description and the link to the
 * card in `opengraph-image.tsx` are hung off this layout instead, which is a
 * server component by default and leaves the page exactly as it was.
 *
 * The layout renders a fragment rather than a wrapper `<div>`. The profile
 * page's stylesheet has selectors that depend on where its container sits, and
 * an extra element between `<main>` and `.container` is the kind of change that
 * shows up as a broken layout rather than as an error.
 */

import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { getProfileForOg, ogIdentityLabel } from '@/lib/og-data';
import { siteOrigin } from '@/lib/site-url';

/**
 * The rendered shell is the same for everybody — the page fetches its own data
 * in the browser — so the only thing that varies per request is the metadata
 * below, and holding it for five minutes matches the `s-maxage` on
 * `/api/flushes/profile-stats`, which is where the same numbers come from.
 * Without this the route has no revalidation window at all and a total
 * described in the `<meta>` tags can outlive its truth indefinitely.
 */
export const revalidate = 300;

/** Pinned to en-US, for the same reason the cards pin it: one string per profile. */
const NUMBER_FORMAT = new Intl.NumberFormat('en-US');

export async function generateMetadata(
  props: {
    params: Promise<{ handle: string }>;
  }
): Promise<Metadata> {
  const params = await props.params;
  // Blocking: metadata has to be in the first bytes of the HTML, because the
  // crawlers this exists for do not run JavaScript and never see what the
  // client component fetches afterwards. `getProfileForOg` bounds itself to
  // five seconds and returns null rather than throwing, so the worst case is a
  // slower response with a generic description, not a failed page.
  const profile = await getProfileForOg(params.handle);

  /*
   * Nothing resolved: a generic card, and noindex.
   *
   * This route matches any string, so the title used to be built from whatever
   * was in the URL — `/profile/buy-cheap-widgets-now.example` answered 200 with
   * "@buy-cheap-widgets-now.example on Flushes" in the title and no `robots`
   * directive, which is an unbounded indexable surface on this domain carrying
   * text somebody else chose. The page itself now renders the not-found
   * treatment for an unresolvable handle; this is the half a crawler sees.
   *
   * Null also covers "the AppView did not answer within five seconds", so a
   * real profile can be marked noindex by a slow upstream. That is the right
   * way round: a crawl that skips a real profile is retried, where a fabricated
   * title, once indexed, outlives the request that produced it.
   */
  if (!profile) {
    return {
      title: 'Profile not found · Flushes',
      description: 'There is nobody at that address on Flushes.',
      robots: { index: false, follow: false },
    };
  }

  const label = ogIdentityLabel(profile.handle, 40);
  const title = `${label} on Flushes`;
  const description = describe(label, profile.totalCount, profile.currentStreak);

  const origin = siteOrigin();

  return {
    // `opengraph-image.tsx` next to this file is picked up by filename, so its
    // URL arrives relative and Next needs a base to make it absolute. With none
    // set it falls back to localhost in development and to the deployment's own
    // hostname in production; the root layout never needed one because it
    // writes its `og:image` as an absolute URL, and this is the same origin it
    // uses. On the staging deployment both resolve to testing.flushes.app, so
    // the card being tested is the one this build renders rather than the one
    // production is already serving.
    metadataBase: new URL(origin),
    title,
    description,
    openGraph: {
      title,
      description,
      type: 'profile',
      siteName: 'Flushes',
      // Built from the resolved identity, never from the URL segment: a
      // canonical URL assembled out of whatever was typed would point crawlers
      // at a profile that does not exist, under our domain, with our name on
      // it. The unresolved case returned above and never reaches here.
      url: `${origin}/profile/${encodeURIComponent(profile.handle)}`,
    },
    twitter: { card: 'summary_large_image', title, description },
  };
}

/**
 * The description states the counts and nothing else. A profile that resolved
 * but has never flushed says so plainly: "0 flushes" is a fact about a real
 * account, and it is the description a new user's first shared link will carry.
 */
function describe(label: string, totalCount: number, currentStreak: number): string {
  const flushes = `${NUMBER_FORMAT.format(totalCount)} ${totalCount === 1 ? 'flush' : 'flushes'}`;
  const streak =
    currentStreak > 0
      ? ` Currently on a ${NUMBER_FORMAT.format(currentStreak)}-day streak.`
      : '';
  return `${label} has ${flushes} on Flushes.${streak}`;
}

export default function ProfileLayout({ children }: { children: ReactNode }) {
  return <>{children}</>;
}
