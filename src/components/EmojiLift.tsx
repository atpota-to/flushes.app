'use client';

import { useEffect } from 'react';
import { FLUSH_EMOJIS } from '@/lib/flush-emoji';
import { EMOJI_LIFT_STORAGE_KEY, measureEmojiLift } from '@/lib/emoji-lift';

/**
 * Calibrates --emoji-lift against the emoji font this device actually has.
 *
 * Renders nothing. It waits for two things before measuring: the webfont, so
 * the line box it measures is the one the page will really use, and an idle
 * moment, so a canvas read never competes with the feed's first paint. The
 * result is cached, and the inline script in the layout applies the cached
 * value before the first paint of every subsequent visit — so the correction
 * is only ever late once, by a fraction of a pixel, on the very first load.
 */
export default function EmojiLift(): null {
  useEffect(() => {
    let cancelled = false;

    const apply = () => {
      if (cancelled) return;

      const lift = measureEmojiLift(FLUSH_EMOJIS);
      if (lift === null) return;

      const value = `${lift}em`;
      document.documentElement.style.setProperty('--emoji-lift', value);
      try {
        window.localStorage.setItem(EMOJI_LIFT_STORAGE_KEY, value);
      } catch {
        // Private mode, or storage full. The measurement still applied to this
        // page; only the head-start on the next visit is lost.
      }
    };

    const schedule = () => {
      if (cancelled) return;
      if (typeof window.requestIdleCallback === 'function') {
        window.requestIdleCallback(apply, { timeout: 2000 });
      } else {
        window.setTimeout(apply, 200);
      }
    };

    // document.fonts.ready never rejects, but it also never settles in a few
    // older engines; the race keeps this from being the one thing that stops
    // the calibration from ever running.
    if (document.fonts?.ready) {
      Promise.race([
        document.fonts.ready,
        new Promise((resolve) => window.setTimeout(resolve, 3000)),
      ]).then(schedule);
    } else {
      schedule();
    }

    return () => {
      cancelled = true;
    };
  }, []);

  return null;
}
