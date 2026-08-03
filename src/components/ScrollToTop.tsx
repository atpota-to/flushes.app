'use client';

import { useEffect, useRef } from 'react';
import { usePathname } from 'next/navigation';

/**
 * Starts every new page at the top.
 *
 * The App Router already tries to, but its scroll-to-top is conditional. From
 * next/dist/client/components/layout-router.js:
 *
 *   // If the element's top edge is already in the viewport, exit early.
 *   if (topOfElementInViewport(domNode, viewportHeight)) return
 *
 * — where "in the viewport" is `rect.top >= 0 && rect.top <= viewportHeight`.
 * So if the incoming page's first element happens to land anywhere on screen,
 * Next leaves the scroll position where it was. That is reachable whenever the
 * new document is shorter than the old one: the browser clamps the scroll
 * offset on commit, and the clamped position can put that element back in
 * view. The same file also skips any element with `position: sticky` or
 * `fixed` and walks to its next sibling, giving up entirely if there is none —
 * and this app has a sticky header.
 *
 * Hence this: unconditional, and it costs one scrollTo per navigation.
 *
 * Back and forward are excluded on purpose. Returning to the feed should put
 * you back where you were reading, which is the one case where holding the
 * scroll position is right — popstate fires before the pathname updates, so
 * the flag is already set by the time the effect below runs.
 */
export default function ScrollToTop(): null {
  const pathname = usePathname();
  const restoring = useRef(false);

  useEffect(() => {
    const onPopState = () => {
      restoring.current = true;
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  useEffect(() => {
    if (restoring.current) {
      restoring.current = false;
      return;
    }
    // A link to #section is asking for a position that is not the top.
    if (window.location.hash) return;
    window.scrollTo(0, 0);
  }, [pathname]);

  return null;
}
