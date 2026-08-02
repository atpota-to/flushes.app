'use client';

import React, { createContext, useContext, useState, useEffect, ReactNode } from 'react';

export type Theme = 'light' | 'dark' | 'system';

export const THEME_STORAGE_KEY = 'theme';

export interface ThemeContextType {
  theme: Theme;
  setTheme: (theme: Theme) => void;
}

const ThemeContext = createContext<ThemeContextType>({
  theme: 'system',
  setTheme: () => {},
});

/**
 * How theming works here.
 *
 * globals.css defines the palette three ways:
 *   :root                                     light
 *   [data-theme="dark"]                       explicit dark
 *   @media (prefers-color-scheme: dark)
 *     :root:not([data-theme="light"])         system dark, unless forced light
 *
 * So "system" is the *absence* of the attribute and the media query does the
 * work. This provider only has to stamp `data-theme` for the two explicit
 * choices and remove it otherwise.
 *
 * The first paint is handled by a blocking script in the document head (see
 * layout.tsx) rather than here — an effect necessarily runs after paint, so
 * doing it here alone is what made the page flash the wrong theme on every
 * load for anyone whose stored preference disagreed with their OS.
 *
 * This used to also toggle a `.dark` class on <html>, in both branches, plus
 * a matchMedia listener whose only action was toggling that class. No CSS
 * file in the project has ever contained a `.dark` selector, so all of it was
 * dead; it is gone.
 */
export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setThemeState] = useState<Theme>('system');

  // Adopt the stored preference. The blocking script has already applied it to
  // the DOM; this just brings React's state into agreement so the toggle shows
  // the right icon.
  useEffect(() => {
    const stored = localStorage.getItem(THEME_STORAGE_KEY) as Theme | null;
    if (stored === 'light' || stored === 'dark' || stored === 'system') {
      setThemeState(stored);
    }
  }, []);

  const setTheme = (next: Theme) => {
    setThemeState(next);
    try {
      localStorage.setItem(THEME_STORAGE_KEY, next);
    } catch {
      // Private mode / storage disabled: the choice just won't persist.
    }
    applyTheme(next);
  };

  return (
    <ThemeContext.Provider value={{ theme, setTheme }}>
      {children}
    </ThemeContext.Provider>
  );
}

function applyTheme(theme: Theme) {
  const root = document.documentElement;
  if (theme === 'system') {
    root.removeAttribute('data-theme');
  } else {
    root.setAttribute('data-theme', theme);
  }
}

export function useTheme() {
  return useContext(ThemeContext);
}
