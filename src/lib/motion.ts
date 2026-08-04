'use client';

import { useEffect, useState } from 'react';

/**
 * Whether the visitor has asked for less movement.
 *
 * globals.css already neutralises CSS animation and transition under
 * `prefers-reduced-motion: reduce`, and for anything declarative that is the
 * whole story — nothing needs to consult this. What needs it is the motion
 * this app drives from JavaScript: a canvas loop, a droplet animated per
 * frame, a burst of DOM particles. None of those are reachable by a media
 * query, and a 0.01ms animation-duration does not stop a requestAnimationFrame
 * loop that is painting a wave.
 *
 * The rule of thumb, applied throughout: direct manipulation stays (a row that
 * stopped following the finger would be broken, not calm), decoration goes,
 * and the outcome of every gesture is unchanged either way.
 */
const QUERY = '(prefers-reduced-motion: reduce)';

/**
 * The imperative read, for event handlers and non-React helpers.
 *
 * Answers false during server rendering, which is the same thing the hook
 * below reports before it mounts — so the two never disagree on a first paint.
 */
export function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || !window.matchMedia) return false;
  return window.matchMedia(QUERY).matches;
}

/**
 * The reactive read, for components that render differently.
 *
 * Starts false rather than reading the query during render: matchMedia does
 * not exist on the server, and seeding from it in useState would give the
 * client a first render the server's markup does not match.
 */
export function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false);

  useEffect(() => {
    if (!window.matchMedia) return;
    const mq = window.matchMedia(QUERY);
    setReduced(mq.matches);

    const onChange = (event: MediaQueryListEvent) => setReduced(event.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  return reduced;
}

/**
 * A short haptic tick, where the platform has one.
 *
 * Android Chrome vibrates; iOS Safari has no Vibration API at all and never
 * will, so this is silently nothing on the phone most of this app's visitors
 * are holding. It is here because it costs one line and materially improves
 * the gestures for the half that do get it — not because it can be relied on.
 * Suppressed under reduced motion: the setting is about vestibular comfort,
 * and a buzz against the palm is the same class of stimulus.
 */
export function tick(pattern: number | number[] = 10): void {
  if (typeof navigator === 'undefined' || !navigator.vibrate) return;
  if (prefersReducedMotion()) return;
  try {
    navigator.vibrate(pattern);
  } catch {
    // Some browsers throw when the document has never been interacted with.
  }
}
