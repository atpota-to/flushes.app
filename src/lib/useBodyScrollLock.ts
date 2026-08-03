'use client';

import { useEffect } from 'react';

/**
 * Freezes the page behind an open dialog, without moving it.
 *
 * `overflow: hidden` on its own is not enough: on any desktop that draws a
 * classic scrollbar, removing the scrollbar hands its width back to the
 * viewport, and every centred or full-width element on the page jumps sideways
 * the moment a dialog opens — then jumps back when it closes. The fix is to
 * replace the scrollbar with padding of exactly its width.
 *
 * The measurement has to happen before overflow is set, because that is what
 * makes the scrollbar disappear. Overlay scrollbars (iOS, and macOS unless a
 * mouse is attached) take no layout space, so the difference is 0 and no
 * padding is added.
 */
export function useBodyScrollLock(locked: boolean): void {
  useEffect(() => {
    if (!locked) return;

    const { body, documentElement } = document;
    const previousOverflow = body.style.overflow;
    const previousPadding = body.style.paddingRight;

    const scrollbarWidth = window.innerWidth - documentElement.clientWidth;

    body.style.overflow = 'hidden';
    if (scrollbarWidth > 0) {
      // Add to whatever padding the page already had rather than replacing it.
      const current = parseFloat(getComputedStyle(body).paddingRight) || 0;
      body.style.paddingRight = `${current + scrollbarWidth}px`;
    }

    return () => {
      body.style.overflow = previousOverflow;
      body.style.paddingRight = previousPadding;
    };
  }, [locked]);
}
