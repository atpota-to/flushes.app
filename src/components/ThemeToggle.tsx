'use client';

import { useTheme, Theme } from '@/lib/theme-context';
import React, { useState, useEffect } from 'react';
import { Monitor, Moon, Sun } from 'lucide-react';
import styles from './ThemeToggle.module.css';

const NEXT_THEME: Record<Theme, Theme> = {
  light: 'dark',
  dark: 'system',
  system: 'light',
};

export default function ThemeToggle() {
  // The stored preference is only knowable in the browser, so the server has
  // to render *something*. We render the light-mode resting state and swap
  // once mounted, which keeps the markup identical across hydration.
  //
  // This previously called useTheme() inside a try/catch to "avoid SSR
  // errors" — a conditional hook, which breaks the Rules of Hooks. It only
  // appeared to work because useContext never throws: it falls back to the
  // context default. The provider renders on the server now, so the hook can
  // be called normally.
  const [mounted, setMounted] = useState(false);
  const { theme, setTheme } = useTheme();

  useEffect(() => {
    setMounted(true);
  }, []);

  const themeState: Theme = mounted ? theme : 'light';

  const toggleTheme = () => setTheme(NEXT_THEME[themeState]);

  const getIcon = () => {
    if (themeState === 'light') return <Sun size={18} aria-hidden="true" />;
    if (themeState === 'dark') return <Moon size={18} aria-hidden="true" />;
    return <Monitor size={18} aria-hidden="true" />;
  };

  const getLabel = () => {
    if (themeState === 'light') return 'Light';
    if (themeState === 'dark') return 'Dark';
    return 'System';
  };

  return (
    <button
      className={`${styles.themeToggle} font-medium`}
      onClick={toggleTheme}
      // Opens with the visible label, because an accessible name that does not
      // contain it leaves anyone using speech input with nothing to say — they
      // can see "Light" on the button and "Switch to dark theme" does not
      // answer to it (WCAG 2.5.3).
      aria-label={`${getLabel()} theme. Switch to ${NEXT_THEME[themeState]}.`}
    >
      {getIcon()}
      <span className={`${styles.themeLabel} font-medium`}>{getLabel()}</span>
    </button>
  );
}