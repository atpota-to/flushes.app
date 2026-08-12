'use client';

import { usePathname } from 'next/navigation';

/**
 * A link to sign in that comes back to where it was pressed.
 *
 * Every conversion prompt in the engagement layer points at /login — "Sign in
 * to react" under a reaction bar, "Sign in to reply" under a thread, the
 * notice when a grant has expired. All of them used to be a plain `/login`,
 * and signing in landed you on the feed, so the flush somebody had followed a
 * shared link to read was gone and they had to find it again. That is the
 * worst place in the app to lose someone: they arrived from outside, on a
 * permalink, and pressed the one button that says what to do next.
 *
 * The machinery to return already existed — `signIn` takes a `returnTo` and
 * carries it as the OAuth request's app state, and /settings uses it when it
 * sends somebody off to widen a grant. Only the ordinary sign-in path never
 * passed one.
 *
 * `usePathname` rather than the full URL: it needs no Suspense boundary, where
 * `useSearchParams` would opt every page rendering one of these prompts out of
 * static prerendering. Nothing that shows a sign-in prompt carries state in its
 * query string.
 *
 * The value is validated where it is consumed, not here — see the note in
 * `auth-context` about protocol-relative URLs. This only has to build it.
 */
export function useSignInHref(): string {
  const pathname = usePathname();

  // No path, or already at the sign-in page: a `next` pointing at /login would
  // send somebody back to a form they have just finished with.
  if (!pathname || pathname === '/login' || pathname.startsWith('/auth/')) {
    return '/login';
  }

  return `/login?next=${encodeURIComponent(pathname)}`;
}
