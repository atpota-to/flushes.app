'use client';

import { prefersReducedMotion } from './motion';

/**
 * Soap.
 *
 * Bubbles rise off an element that was tapped. Used for the things in this app
 * that look pressable and are not — a stats tile, an achievement someone has
 * earned, the roll in the navigation bar — so that a tap on them returns
 * *something* rather than nothing at all.
 *
 * Two implementation choices worth defending:
 *
 * The layer is `position: fixed` on <body> rather than a child of whatever was
 * tapped. A tile is a grid item inside an `overflow: hidden` card on half the
 * surfaces this is used from, and bubbles parented inside one would be clipped
 * at its edge — which reads as bubbles hitting a ceiling. Fixed positioning
 * against the viewport also means no caller needs `position: relative`, so
 * adding soap to a new element is one call and no CSS.
 *
 * Each bubble is two nested elements. The outer one rises and fades on a
 * single keyframe; the inner one wobbles sideways on a second, shorter loop.
 * Composing them is what makes the path read as a bubble finding its way up
 * through water rather than as a sprite on a track — and doing it with two
 * transforms costs the compositor nothing, where one keyframe describing the
 * same path would need a dozen stops per bubble.
 */

/** Above the tile wall and the page, below the nav bar and any open sheet. */
const LAYER_ID = 'soap-layer';

interface SoapOptions {
  /** How many bubbles. Clamped to something a phone can composite. */
  count?: number;
  /** Roughly how far up they get, in pixels. */
  rise?: number;
  /** Bubble diameter range, in pixels. */
  size?: [number, number];
}

function layer(): HTMLElement | null {
  if (typeof document === 'undefined') return null;
  let node = document.getElementById(LAYER_ID);
  if (!node) {
    node = document.createElement('div');
    node.id = LAYER_ID;
    node.className = 'soap-layer';
    node.setAttribute('aria-hidden', 'true');
    document.body.appendChild(node);
  }
  return node;
}

function rand(a: number, b: number): number {
  return a + Math.random() * (b - a);
}

/**
 * Sends a few bubbles up from `origin`.
 *
 * Silently does nothing under reduced motion, and nothing on the server. The
 * caller's own behaviour must never depend on it having happened.
 */
export function blowBubbles(
  origin: Element | null | undefined,
  options: SoapOptions = {},
): void {
  if (!origin || prefersReducedMotion()) return;

  const host = layer();
  if (!host) return;

  const rect = origin.getBoundingClientRect();
  // An element scrolled out of view still answers getBoundingClientRect with
  // coordinates; bubbles from one would appear over unrelated content.
  if (rect.bottom < 0 || rect.top > window.innerHeight) return;

  const count = Math.max(1, Math.min(options.count ?? 7, 14));
  const rise = options.rise ?? rand(90, 150);
  const [minSize, maxSize] = options.size ?? [8, 20];

  for (let i = 0; i < count; i += 1) {
    const track = document.createElement('span');
    track.className = 'soap-track';

    // Across the width of what was tapped, and from a little above its bottom
    // edge — bubbles that start exactly on the boundary look like they are
    // leaking out from under it.
    track.style.left = `${rect.left + rand(0.1, 0.9) * rect.width}px`;
    track.style.top = `${rect.bottom - rand(4, Math.min(20, rect.height))}px`;
    track.style.setProperty('--soap-rise', `-${Math.round(rise * rand(0.7, 1.15))}px`);

    const duration = Math.round(rand(1400, 2400));
    track.style.setProperty('--soap-dur', `${duration}ms`);
    // Stagger, so a burst reads as several bubbles rather than one wide one.
    track.style.setProperty('--soap-delay', `${Math.round(i * rand(20, 70))}ms`);

    const bubble = document.createElement('span');
    bubble.className = 'soap-bubble';
    const size = Math.round(rand(minSize, maxSize));
    bubble.style.width = `${size}px`;
    bubble.style.height = `${size}px`;
    bubble.style.setProperty(
      '--soap-drift',
      `${Math.round(rand(8, 26)) * (Math.random() < 0.5 ? -1 : 1)}px`,
    );
    bubble.style.setProperty('--soap-wobble', `${Math.round(rand(700, 1300))}ms`);

    track.appendChild(bubble);
    host.appendChild(track);

    // animationend rather than a timer: a tab backgrounded mid-rise pauses the
    // animation but not setTimeout, which would strip the node while it was
    // still on screen and leave bubbles vanishing on return.
    track.addEventListener(
      'animationend',
      () => {
        track.remove();
      },
      { once: true },
    );
  }
}
