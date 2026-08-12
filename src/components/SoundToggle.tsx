'use client';

import React, { useEffect, useRef, useState } from 'react';
import { Volume2, VolumeX } from 'lucide-react';
import styles from './SoundToggle.module.css';
import { useSound } from '@/lib/sound-context';

/**
 * The switch for the app's sound effects, sitting beside the theme toggle in
 * the navigation panel.
 *
 * Same hydration dance as ThemeToggle: the stored preference is only knowable
 * in the browser, so the server renders the off state and this swaps once
 * mounted. Off is also the default, so the pre-mount render is what the great
 * majority of visitors will keep — the swap is the exception, not the rule.
 *
 * Switching it ON plays a drop, immediately. That is the point: a mute button
 * that gives no sign it worked is a button you press twice.
 */
export default function SoundToggle() {
  const [mounted, setMounted] = useState(false);
  const { enabled, setEnabled, play } = useSound();

  useEffect(() => {
    setMounted(true);
  }, []);

  const on = mounted && enabled;

  /**
   * Whether the change about to arrive is one the reader asked for.
   *
   * `enabled` moves for two different reasons and the effect below can't tell
   * them apart on its own. The provider initialises it to false and reads the
   * stored preference in an effect, so on every load for someone who has sound
   * on it goes false -> true a tick after mount — which is indistinguishable
   * from a press, and meant the app announced itself with a bubble on every
   * single page view. The `mounted` guard did not catch it: `mounted` flips in
   * its own effect and this one is keyed on `enabled`, so the run that matters
   * happens later, with mounted already true.
   */
  const pressed = useRef(false);

  const toggle = () => {
    const next = !on;
    pressed.current = true;
    setEnabled(next);
    // play() reads `enabled` from the context, which has not re-rendered yet,
    // so this call would be swallowed. The sample is fired by the effect below
    // instead, once the new value is live.
  };

  // Confirms the switch with the thing being switched on — the same bright
  // bubble every button in the app now answers with, so what you hear here is
  // a fair sample of what you have just turned on.
  useEffect(() => {
    if (!pressed.current) return;
    pressed.current = false;
    if (!enabled) return;
    play('tapBright');
    // Deliberately keyed to `enabled` alone: this should fire when sound is
    // turned on, not on every render while it is on.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled]);

  return (
    <button
      type="button"
      className={`${styles.soundToggle} font-medium`}
      onClick={toggle}
      // No aria-label. The state is announced once, by aria-pressed; the label
      // used to say it a second time in its own words, so this read as "Sound
      // on. Turn off., toggle button, pressed". The visible <span> below is the
      // accessible name on its own, which is the strongest form of WCAG 2.5.3
      // compliance available — the name is the visible label rather than merely
      // containing it. ThemeToggle needs a label because its visible text is
      // the current theme rather than what the control is.
      aria-pressed={on}
    >
      {on ? (
        <Volume2 size={18} aria-hidden="true" />
      ) : (
        <VolumeX size={18} aria-hidden="true" />
      )}
      <span className={`${styles.soundLabel} font-medium`}>Sound</span>
    </button>
  );
}
