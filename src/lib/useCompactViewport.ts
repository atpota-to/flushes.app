'use client';

import { useEffect, useState } from 'react';

/**
 * The width below which a picker is a thumb's problem rather than a pointer's.
 *
 * The exact complement of the `(min-width: 640px)` the sheet modules and
 * `useSheetDialog` use, and deliberately the same number: above it a sheet is a
 * centred dialog being driven by a mouse, where a grid of thirty emoji is a
 * better control than a dial — every one of them is one click away, and no
 * amount of spring makes spinning to an emoji faster than pointing at it. Below
 * it there is a thumb and no room, which is the case the dial was drawn for.
 */
const COMPACT = '(max-width: 639px)';

/**
 * Whether this viewport gets the thumb-shaped controls.
 *
 * `false` through SSR and the first client render, always: the server has no
 * viewport to measure, so anything else would be a guess that React then has to
 * reconcile against the real markup. The effect corrects it in the same commit
 * the page hydrates in, and every consumer of this hook is either mounted by a
 * tap (the sheets) or swaps an attribute rather than an element (the reaction
 * chip), so the one desktop-shaped render costs nothing visible.
 */
export function useCompactViewport(): boolean {
  const [compact, setCompact] = useState(false);

  useEffect(() => {
    const query = window.matchMedia(COMPACT);
    const sync = () => setCompact(query.matches);
    sync();
    query.addEventListener('change', sync);
    return () => query.removeEventListener('change', sync);
  }, []);

  return compact;
}
