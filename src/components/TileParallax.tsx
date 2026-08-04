'use client';

import { useEffect } from 'react';

/**
 * A tile that isn't flat.
 *
 * The bathroom wall behind the whole app is a real diamond tile, and it sits
 * dead still. Moving it a few pixels against the pointer is enough to make the
 * cards read as sitting in FRONT of it rather than being printed on it, which
 * is the one thing the shading and the coloured shadows cannot say on their
 * own — they establish that a card is inflated, not that there is a gap
 * between it and the wall.
 *
 * Renders nothing. It writes --wall-x / --wall-y on <body>, and globals.css
 * hands them to the transform on `body::before` and `.glints`. A component
 * rather than a script tag because it has to be torn down cleanly on
 * navigation, and a pseudo-element cannot be given an inline style directly.
 *
 * Four rules it follows, each of which is the difference between this being
 * pleasant and being a nuisance:
 *
 *   Pointer only, never scroll. Scroll-linked parallax is the one that makes
 *   people motion-sick, and it is also the one that fights the browser's own
 *   scrolling. This moves when a mouse moves and at no other time.
 *
 *   Fine pointers only. A touch screen has no pointer at rest, so on a phone
 *   this would fire once per tap and jerk the wall. `(pointer: fine)` is the
 *   gate, and a phone simply gets the flat wall it has always had.
 *
 *   Off entirely under prefers-reduced-motion, checked live rather than once,
 *   so turning the setting on stops it without a reload.
 *
 *   Eight pixels, total. The wall's tile is 40px, so this is a fifth of one
 *   cell — enough to register as depth and far too little to read as the
 *   background sliding about.
 */

/** Maximum travel in each axis, in CSS pixels. See the note above. */
const MAX = 8;

export default function TileParallax() {
  useEffect(() => {
    const fine = window.matchMedia('(pointer: fine)');
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');

    let frame = 0;
    let pendingX = 0;
    let pendingY = 0;

    const write = (x: number, y: number) => {
      document.body.style.setProperty('--wall-x', `${x.toFixed(2)}px`);
      document.body.style.setProperty('--wall-y', `${y.toFixed(2)}px`);
    };

    const clear = () => {
      document.body.style.removeProperty('--wall-x');
      document.body.style.removeProperty('--wall-y');
    };

    const flush = () => {
      frame = 0;
      write(pendingX, pendingY);
    };

    const onPointerMove = (event: PointerEvent) => {
      // Mouse and pen only. A touch contact reports 'touch' and is ignored even
      // on a hybrid device, where matchMedia says the machine has a fine
      // pointer but the finger currently on the glass is not it.
      if (event.pointerType === 'touch') return;

      // Away from centre, so the wall leans opposite the pointer — the same
      // direction a real surface behind glass would appear to shift.
      const nx = event.clientX / window.innerWidth - 0.5;
      const ny = event.clientY / window.innerHeight - 0.5;
      pendingX = -nx * MAX * 2;
      pendingY = -ny * MAX * 2;

      // One write per frame however many events arrive. A high-polling-rate
      // mouse sends several hundred a second.
      if (!frame) frame = requestAnimationFrame(flush);
    };

    const onPointerLeave = () => {
      pendingX = 0;
      pendingY = 0;
      if (!frame) frame = requestAnimationFrame(flush);
    };

    const attach = () => {
      window.addEventListener('pointermove', onPointerMove, { passive: true });
      document.addEventListener('pointerleave', onPointerLeave);
    };

    const detach = () => {
      window.removeEventListener('pointermove', onPointerMove);
      document.removeEventListener('pointerleave', onPointerLeave);
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
      clear();
    };

    // Re-evaluated whenever either query changes, so plugging in a mouse or
    // turning on Reduce Motion takes effect without a reload.
    const sync = () => {
      detach();
      if (fine.matches && !reduced.matches) attach();
    };

    sync();
    fine.addEventListener('change', sync);
    reduced.addEventListener('change', sync);

    return () => {
      fine.removeEventListener('change', sync);
      reduced.removeEventListener('change', sync);
      detach();
    };
  }, []);

  return null;
}
