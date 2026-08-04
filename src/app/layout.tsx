import type { Metadata, Viewport } from 'next';
import './globals.css';
/* Side-effect import, so the status-screen styles land in the always-loaded
   chunk. not-found.tsx, error.tsx and loading.tsx are the only importers of
   this module, and a 404 for an unmatched URL renders not-found.tsx inside
   whichever route tree matched — picking up that route's CSS, not this
   module's chunk. Without this the 404 and error screens render unstyled. */
import '@/components/Skeleton.module.css';
import { AuthProvider } from '@/lib/auth-context';
import { ThemeProvider } from '@/lib/theme-context';
import { SoundProvider } from '@/lib/sound-context';
// From lib/theme, not lib/theme-context: this is a Server Component, and a
// plain value imported across a 'use client' boundary arrives as a reference
// proxy rather than the string. See the note in lib/theme.ts.
import { THEME_STORAGE_KEY, DEFAULT_THEME } from '@/lib/theme';
import NavigationBar from '@/components/NavigationBar';
import SiteFooter from '@/components/SiteFooter';
import EmojiLift from '@/components/EmojiLift';
import ScrollToTop from '@/components/ScrollToTop';
import { EMOJI_LIFT_STORAGE_KEY } from '@/lib/emoji-lift';
import { siteOrigin } from '@/lib/site-url';
import { Analytics } from "@vercel/analytics/react"

/**
 * viewport-fit=cover is what lets the page own the full screen on a notched
 * phone. Without it the layout viewport stops below the status bar, so the
 * fixed tile wall (inset: 0) stops there too and iOS fills the strip above
 * with a flat band of the canvas colour — a solid bar sitting over a patterned
 * page. With it, the wall runs edge to edge and content scrolls under the
 * status bar the way it should. .site-header already holds itself clear of the
 * notch with env(safe-area-inset-top).
 *
 * themeColor is the light ground, and the script below moves it for dark: the
 * two-value `media` form would key it to the OS preference, which this app
 * deliberately no longer follows.
 */
export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  themeColor: '#dceefb',
};

/** Kept beside the palette in globals.css — the two grounds, for theme-color. */
const GROUND = { light: '#dceefb', dark: '#0e1c28' };

/**
 * Applies the stored theme before first paint.
 *
 * Always stamps the attribute, falling back to light — there is no "system"
 * any more, so an unset data-theme is a state the palette should never be left
 * in. Anything other than the two live values (including a 'system' left in
 * storage from before the option was removed) resolves to the default. Runs
 * synchronously in <head>, ahead of any rendering, which is what stops the
 * wrong-theme flash that the provider's effect could not prevent.
 *
 * The constants are interpolated from lib/theme rather than lib/theme-context
 * for a load-bearing reason — see the note in lib/theme.ts. Importing them
 * through the client module produced `localStorage.getItem({})` in the built
 * script, so the stored preference was never read at all.
 */
const themeScript = `(function(){try{var t=localStorage.getItem(${JSON.stringify(
  THEME_STORAGE_KEY,
)});var m=t==='dark'?'dark':${JSON.stringify(DEFAULT_THEME)};
document.documentElement.setAttribute('data-theme',m);
var e=document.querySelector('meta[name="theme-color"]');
if(e){e.setAttribute('content',${JSON.stringify(GROUND)}[m])}
}catch(e){document.documentElement.setAttribute('data-theme',${JSON.stringify(
  DEFAULT_THEME,
)})}})()`;

/**
 * Applies the emoji correction measured on a previous visit, before first paint.
 *
 * The measurement itself is far too heavy for a blocking script — it wants a
 * canvas, a layout probe and the webfont — so EmojiLift does it once the page
 * is idle and leaves the answer here. This only reads it back, and only if it
 * still looks like the small em length it is supposed to be, so a hand-edited
 * or stale storage value cannot inject anything into a style declaration.
 */
const emojiLiftScript = `(function(){try{var v=localStorage.getItem(${JSON.stringify(
  EMOJI_LIFT_STORAGE_KEY,
)});if(v&&/^-?0?\\.?\\d{1,6}em$/.test(v)){document.documentElement.style.setProperty('--emoji-lift',v)}}catch(e){}})()`;

/**
 * Read once, at module scope, and interpolated below.
 *
 * `siteOrigin()` is `https://flushes.app` unless `SITE_ORIGIN` says otherwise,
 * which is how the staging deployment at testing.flushes.app ends up
 * advertising its own card and its own canonical URL instead of pointing every
 * unfurl back at production. Evaluated at build time for the statically
 * prerendered pages and at request time for the rest; Vercel exposes project
 * environment variables to both, so either is correct.
 */
const ORIGIN = siteOrigin();

export const metadata: Metadata = {
  title: "Flushes",
  description: 'The Internet\'s Bathroom. Post your flushes, see who else is in there, and keep every record in your own AT Protocol repo.',
  // Add the custom shortcut-version meta tag
  other: {
    'shortcut-version': '2.0',
  },
  icons: {
    icon: '/favicon.png',
  },
  openGraph: {
    title: 'Flushes',
    description: 'The Internet\'s Bathroom. Post your flushes, see who else is in there, and keep every record in your own AT Protocol repo.',
    url: ORIGIN,
    siteName: 'Flushes',
    images: [
      {
        url: `${ORIGIN}/og-image.jpg`,
        width: 1200,
        height: 630,
        alt: 'Flushes',
      }
    ],
    locale: 'en_US',
    type: 'website',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Flushes',
    description: 'The Internet\'s Bathroom. Post your flushes, see who else is in there, and keep every record in your own AT Protocol repo.',
    images: [`${ORIGIN}/og-image.jpg`],
  }
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    // suppressHydrationWarning: the script above mutates <html> before React
    // hydrates, so the server and client markup differ by that one attribute
    // by design.
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
        <script dangerouslySetInnerHTML={{ __html: emojiLiftScript }} />
        <link rel="stylesheet" href="https://use.typekit.net/gik3riw.css" />
      </head>
      <body>
        {/* Sparkle glints on the tile wall — part of the wet finish, painted
            at z-index -1 with the wall itself. Decorative only.

            Weighted toward the left and right edges: those are the gutters
            beside the content column, the strips of wall you can actually see
            at every width. The delays are deliberately uneven — evenly spaced
            ones read as a metronome. */}
        <div className="glints" aria-hidden="true">
          <span style={{ left: '5%', top: '14%', '--glint-size': '30px' } as React.CSSProperties} />
          <span style={{ left: '92%', top: '9%', animationDelay: '1.1s', '--glint-size': '22px' } as React.CSSProperties} />
          <span style={{ left: '8%', top: '47%', animationDelay: '2.4s', '--glint-size': '18px' } as React.CSSProperties} />
          <span style={{ left: '95%', top: '38%', animationDelay: '0.5s', '--glint-size': '28px' } as React.CSSProperties} />
          <span style={{ left: '3%', top: '78%', animationDelay: '1.9s', '--glint-size': '24px' } as React.CSSProperties} />
          <span style={{ left: '89%', top: '71%', animationDelay: '3.1s', '--glint-size': '20px' } as React.CSSProperties} />
          <span style={{ left: '48%', top: '4%', animationDelay: '2.7s', '--glint-size': '16px' } as React.CSSProperties} />
          <span style={{ left: '30%', top: '92%', animationDelay: '0.9s', '--glint-size': '22px' } as React.CSSProperties} />
          <span style={{ left: '73%', top: '88%', animationDelay: '3.6s', '--glint-size': '17px' } as React.CSSProperties} />
        </div>
        <ScrollToTop />
        <AuthProvider>
          <ThemeProvider>
            {/* Inside ThemeProvider so the navigation panel can read both from
                one place. There is no blocking script for this one and none is
                needed: silence is both the default and the safe direction to
                be wrong in for the moment before the effect runs. */}
            <SoundProvider>
              <header className="site-header">
                <NavigationBar />
              </header>
              <main>{children}</main>
              {/* Outside <main>, so it is a sibling of the page rather than
                  part of it: a footer inside the main landmark is announced as
                  page content, and this is site furniture. It sets its own
                  measure — see the module. */}
              <SiteFooter />
            </SoundProvider>
          </ThemeProvider>
        </AuthProvider>
        <EmojiLift />
        <Analytics />
      </body>
    </html>
  );
}