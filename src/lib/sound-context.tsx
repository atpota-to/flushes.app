'use client';

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import {
  DEFAULT_SOUND,
  SOUND_STORAGE_KEY,
  closeSound,
  playSound,
  type SoundName,
  type SoundPref,
} from './sound';

export { DEFAULT_SOUND, SOUND_STORAGE_KEY };
export type { SoundName, SoundPref };

interface SoundContextType {
  enabled: boolean;
  setEnabled: (on: boolean) => void;
  /** A no-op while sound is off, so call sites need no guard. */
  play: (name: SoundName) => void;
}

const SoundContext = createContext<SoundContextType>({
  enabled: false,
  setEnabled: () => {},
  play: () => {},
});

/**
 * Whether the app is allowed to make noise.
 *
 * Modelled on ThemeProvider, with one difference that matters: there is no
 * blocking script for this and there does not need to be. An unread theme
 * preference flashes the wrong palette; an unread sound preference costs
 * nothing, because silence is both the default and the safe direction to be
 * wrong in for the few milliseconds before the effect runs.
 */
export function SoundProvider({ children }: { children: ReactNode }) {
  const [enabled, setEnabledState] = useState(false);

  useEffect(() => {
    try {
      const stored = localStorage.getItem(SOUND_STORAGE_KEY);
      if (stored === 'on' || stored === 'off') setEnabledState(stored === 'on');
      else setEnabledState(DEFAULT_SOUND === 'on');
    } catch {
      // Private mode: stays off.
    }
  }, []);

  const setEnabled = useCallback((on: boolean) => {
    setEnabledState(on);
    try {
      localStorage.setItem(SOUND_STORAGE_KEY, on ? 'on' : 'off');
    } catch {
      // The choice just won't persist.
    }
    // Hand the tab's audio session back when switched off, rather than leaving
    // a silent context open for the rest of the visit.
    if (!on) closeSound();
  }, []);

  const play = useCallback(
    (name: SoundName) => {
      if (!enabled) return;
      playSound(name);
    },
    [enabled],
  );

  const value = useMemo(
    () => ({ enabled, setEnabled, play }),
    [enabled, setEnabled, play],
  );

  return <SoundContext.Provider value={value}>{children}</SoundContext.Provider>;
}

export function useSound() {
  return useContext(SoundContext);
}
