'use client';

import { useCallback } from 'react';
import type React from 'react';
import { blowBubbles } from './soap';
import { useSound } from './sound-context';

/**
 * Makes something inert answer to a tap.
 *
 * For the parts of the app that look pressable and are not — a stats tile, an
 * achievement somebody has earned, the big running total. They are cards with
 * the same inflated shape as every button in the system, so people press them,
 * and until now pressing them did nothing at all.
 *
 * Bubbles rather than a state change, deliberately. The point is to answer
 * without pretending there is something behind the tile: soap is obviously a
 * flourish, where a highlight or a lift would read as a control that had
 * failed to do its job.
 *
 * Returns one handler that can be spread across every tile in a list — the
 * bubbles come off `event.currentTarget`, so a single memoised function serves
 * a whole grid rather than one closure per card.
 *
 * Nothing is added to the accessibility tree by design. These stay plain
 * divs and list items with no role and no tab stop, because a decoration that
 * announced itself as a button would be a worse lie than the silence it
 * replaces. Keyboard users lose nothing: there was never anything to activate.
 */
export function useSoapTap(count = 6) {
  const { play } = useSound();

  return useCallback(
    (event: React.PointerEvent<HTMLElement>) => {
      // Primary button only; a right-click is a context menu, not a tap.
      if (event.button !== 0) return;
      blowBubbles(event.currentTarget, { count });
      play('pop');
    },
    [count, play],
  );
}
