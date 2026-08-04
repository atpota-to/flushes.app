'use client';

import { useEffect } from 'react';
import { useSound } from '@/lib/sound-context';
import type { SoundName } from '@/lib/sound';

/**
 * Gives every button in the app a bubble when it is pressed.
 *
 * One delegated listener on the document rather than a handler on each of the
 * several dozen buttons in this codebase. Three reasons, in order of how much
 * they matter:
 *
 *   A button added next week gets a sound without anybody remembering to wire
 *   one up, which is the only version of "across the board" that stays true.
 *
 *   The alternative is threading `play` through every component that owns a
 *   button — the composer, the sheets, the reaction bar, the dial, the nav —
 *   and that is a lot of components learning about audio for no other reason.
 *
 *   It is one listener rather than fifty closures.
 *
 * On `click`, not `pointerdown`. A click is what a keyboard produces on Enter
 * and Space, so this covers keyboard activation for free and at exactly the
 * same moment; pointerdown would have made buttons sound only for people using
 * a pointer, which is the wrong half of the audience to leave in silence.
 *
 * Opting out and opting up, via `data-sound` on the button (or on anything it
 * sits inside):
 *
 *   data-sound="none"    silent — for a control that already makes its own
 *                        noise, so it does not double up
 *   data-sound="bright"  the brighter bubble, for something that opens more
 *                        than itself
 *   data-sound="soft"    the lower, quieter one, for closing and dismissing
 *
 * Anchors need `data-sound` to be heard at all. Buttons are unambiguous —
 * every one of them is an action — but a link is usually a word in a sentence,
 * and a page where reading the About text made noises whenever the pointer
 * found a link would be intolerable. The handful of links that are really
 * buttons ask for it by name.
 */

const VARIANTS: Record<string, SoundName> = {
  bright: 'tapBright',
  soft: 'tapSoft',
  tap: 'tap',
};

export default function ButtonSounds() {
  const { play, enabled } = useSound();

  useEffect(() => {
    if (!enabled) return;

    const onClick = (event: MouseEvent) => {
      const target = event.target;
      if (!(target instanceof Element)) return;

      // The nearest thing that is either a control or has asked for a sound.
      const hit = target.closest<HTMLElement>(
        'button, [role="button"], [data-sound]',
      );
      if (!hit) return;

      // aria-disabled only. A real `disabled` button never dispatches click in
      // any engine, so there is nothing to guard — and checking it here was
      // actively wrong: this listener runs after the app's own handler, and a
      // button that disables itself on press (Refresh, while it refreshes) is
      // already disabled by the time the event reaches us. It swallowed the
      // sound on exactly the buttons that most look like they did something.
      // A [role="button"] with aria-disabled does still fire, and should be as
      // silent as the real thing it is imitating.
      if (hit.getAttribute('aria-disabled') === 'true') return;

      // Inherited, so a wrapper can silence or brighten everything inside it.
      const asked = hit.closest<HTMLElement>('[data-sound]')?.dataset.sound;
      if (asked === 'none') return;

      // An anchor with no explicit request is a link in prose. Leave it alone.
      if (!asked && !hit.matches('button, [role="button"]')) return;

      play(asked ? (VARIANTS[asked] ?? 'tap') : 'tap');
    };

    // Bubble phase, so a handler that stops propagation on its own control —
    // SwipeToReact swallows the click a completed drag leaves behind — also
    // stops the sound. That is the correct behaviour: no click happened as far
    // as the app is concerned, so nothing should be heard.
    document.addEventListener('click', onClick);
    return () => document.removeEventListener('click', onClick);
  }, [enabled, play]);

  return null;
}
