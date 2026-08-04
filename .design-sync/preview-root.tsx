// The wrapper every SQUISH component renders inside (cfg.provider → SquishRoot).
//
// This is composition, not invention: the nesting below is exactly what
// src/app/layout.tsx does — AuthProvider ▸ ThemeProvider ▸ SoundProvider ▸
// CascadeProvider — in that order, because ThemeProvider's navigation panel
// reads auth, and Sound/Cascade sit inside both. Four components read these
// contexts and one of them (NavigationBar, via useAuth) throws outright
// without its provider, so an unwrapped card is not a degraded card, it is a
// blank one.
//
// The <style> block is the other half. A preview card's scaffold hardcodes
// `body{background:#fff}` in its <head>, which is fine for a design system
// whose components carry their own background but wrong for this one: SQUISH
// paints the page ground on <html> (--sky-soft) and deliberately stands body's
// own background down to transparent so the fixed tile wall at body::before —
// the bathroom wall the whole app sits on — shows through. A white body hides
// the wall and drops the ground. Rendering the override here rather than
// patching the scaffold keeps it inside the bundle: this <style> lands in the
// DOM after the scaffold's, so equal specificity resolves in document order
// and the wall comes back.

import React from 'react';
import { AuthProvider } from '../src/lib/auth-context';
import { ThemeProvider } from '../src/lib/theme-context';
import { SoundProvider } from '../src/lib/sound-context';
import { CascadeProvider } from '../src/lib/cascade-context';

const GROUND_CSS = `
html { background-color: var(--sky-soft); }
body { background-color: transparent !important; }
`;

export type SquishRootProps = {
  children?: React.ReactNode;
  /** Which palette to stamp on <html> when nothing has set one yet. */
  theme?: 'light' | 'dark';
};

export function SquishRoot({ children, theme = 'light' }: SquishRootProps): JSX.Element {
  // layout.tsx stamps data-theme with an inline script before first paint,
  // because an unset data-theme is a state the palette should never be left
  // in. There is no such script here, so stamp it — but only when it is
  // genuinely unset, so ThemeProvider's own stored choice still wins.
  React.useLayoutEffect(() => {
    const el = document.documentElement;
    if (!el.getAttribute('data-theme')) el.setAttribute('data-theme', theme);
  }, [theme]);

  return (
    <AuthProvider>
      <ThemeProvider>
        <SoundProvider>
          <CascadeProvider>
            <style dangerouslySetInnerHTML={{ __html: GROUND_CSS }} />
            {children}
          </CascadeProvider>
        </SoundProvider>
      </ThemeProvider>
    </AuthProvider>
  );
}

export default SquishRoot;
