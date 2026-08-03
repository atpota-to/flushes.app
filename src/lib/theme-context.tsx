'use client';

import React, { createContext, useContext, useState, useEffect, ReactNode } from 'react';
import { DEFAULT_THEME, THEME_STORAGE_KEY, type Theme } from './theme';

// Re-exported for the client components that already import them from here.
// The definitions live in lib/theme.ts, outside this 'use client' boundary —
// see the note there; a Server Component cannot import them through this file.
export { DEFAULT_THEME, THEME_STORAGE_KEY };
export type { Theme };

export interface ThemeContextType {
  theme: Theme;
  setTheme: (theme: Theme) => void;
}

const ThemeContext = createContext<ThemeContextType>({
  theme: DEFAULT_THEME,
  setTheme: () => {},
});

/**
 * How theming works here.
 *
 * globals.css defines the palette two ways:
 *   :root                    light — the default, and what an unset
 *                            data-theme resolves to
 *   [data-theme="dark"]      dark
 *
 * There used to be a third, "system", which was the *absence* of the attribute
 * with a prefers-color-scheme media query doing the work. It is gone: the
 * toggle is light/dark, light wins when nothing is stored, and the OS
 * preference no longer overrides that. So this provider always stamps
 * data-theme, and the attribute is now the single source of truth for which
 * palette is live — which also means the wall, the gloss and the sparkles have
 * exactly one arm to be tuned in per theme rather than two.
 *
 * The first paint is handled by a blocking script in the document head (see
 * layout.tsx) rather than here — an effect necessarily runs after paint, so
 * doing it here alone is what made the page flash the wrong theme on every
 * load for anyone whose stored preference disagreed with the default.
 */
export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setThemeState] = useState<Theme>(DEFAULT_THEME);

  // Adopt the stored preference. The blocking script has already applied it to
  // the DOM; this just brings React's state into agreement so the toggle shows
  // the right icon.
  useEffect(() => {
    const stored = localStorage.getItem(THEME_STORAGE_KEY);
    // 'system' can still be in storage from before the option was removed;
    // anything that is not one of the two live values falls to the default.
    if (stored === 'light' || stored === 'dark') {
      setThemeState(stored);
    } else {
      applyTheme(DEFAULT_THEME);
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

/** Matches the GROUND map in layout.tsx, which seeds this before first paint. */
const GROUND: Record<Theme, string> = { light: '#dceefb', dark: '#0e1c28' };

function applyTheme(theme: Theme) {
  document.documentElement.setAttribute('data-theme', theme);
  // theme-color tints the browser's own chrome — on iOS, the strip behind the
  // status bar. Left alone it would keep the light ground after a switch to
  // dark, which is the one band of the screen the palette cannot reach.
  document
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute('content', GROUND[theme]);
}

export function useTheme() {
  return useContext(ThemeContext);
}
