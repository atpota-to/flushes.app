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
import { CascadeProvider } from '@/lib/cascade-context';
import { PreferencesProvider } from '@/lib/preferences-context';
// From lib/theme, not lib/theme-context: this is a Server Component, and a
// plain value imported across a 'use client' boundary arrives as a reference
// proxy rather than the string. See the note in lib/theme.ts.
import { THEME_STORAGE_KEY, DEFAULT_THEME } from '@/lib/theme';
import NavigationBar from '@/components/NavigationBar';
import SiteFooter from '@/components/SiteFooter';
import EmojiLift from '@/components/EmojiLift';
import ScrollToTop from '@/components/ScrollToTop';
import TileParallax from '@/components/TileParallax';
import Waterline from '@/components/Waterline';
import ButtonSounds from '@/components/ButtonSounds';
import ServiceWorkerRegistrar from '@/components/ServiceWorkerRegistrar';
import { EMOJI_LIFT_STORAGE_KEY } from '@/lib/emoji-lift';
import Entrance from '@/components/Entrance';
import {
  ENTRANCE_PATH,
  ENTRANCE_STORAGE_KEY,
  ENTRANCE_VERSION,
} from '@/lib/entrance';
import { ENTRANCE_SNAPSHOT } from '@/lib/entrance-snapshot';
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
 * It is necessary and it is not sufficient, which is the answer to "the wall
 * still stops below the clock". viewport-fit only governs where the LAYOUT
 * viewport ends; what decides whether the web view is drawn behind the status
 * bar at all is `apple-mobile-web-app-status-bar-style`, and only its
 * `black-translucent` value does that. Anything else — including its absence —
 * gives the web view a frame that starts under the status bar and lets iOS fill
 * the strip itself, which is the flat band. See `appleWebApp` in the metadata
 * below.
 *
 * In Safari rather than the installed app this is all moot: the strip above the
 * page is Safari's own chrome, it is tinted from theme-color, and no page can
 * paint into it. The wall reaching the top of the screen is a property of the
 * installed app.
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
 * Covers the page before first paint if this visit gets the entrance.
 *
 * components/Entrance cannot decide anything until it has read localStorage,
 * which is one frame after hydration — long enough to show the feed and then
 * drop a door on it. This runs first, in <head>, and stamps the attribute that
 * globals.css paints the cover from; the component clears it.
 *
 * The conditions are the same ones `shouldShowEntrance` checks, restated
 * because this is a string in <head> and cannot import anything. Keep them in
 * step — lib/entrance.ts carries a pointer back here.
 *
 * `closed` comes from the build snapshot, and a shut door skips the once-ever
 * flag: a welcome is shown once, a "we are shut" sign is shown every time. The
 * snapshot is why this can be decided before paint at all. If the site is
 * closed *after* the deploy, the tape goes up on the client instead, about a
 * second in — the honest cost of baking, and the reason /admin says to redeploy
 * for a hard close.
 *
 * The failsafe is not optional. Without it, a JavaScript chunk that never
 * arrives leaves a visitor looking at a flat coloured rectangle with no way
 * out; four seconds is long past when the door should have opened and short
 * enough that nobody sits there wondering.
 */
const entranceScript = `(function(){try{
var p=new URLSearchParams(location.search);
var forced=p.get('entrance')==='1';
if(!forced){
if(location.pathname!==${JSON.stringify(ENTRANCE_PATH)})return;
if(window.matchMedia&&window.matchMedia('(prefers-reduced-motion: reduce)').matches)return;
if(!${JSON.stringify(ENTRANCE_SNAPSHOT.config.closed)}&&localStorage.getItem(${JSON.stringify(
  ENTRANCE_STORAGE_KEY,
)})===${JSON.stringify(ENTRANCE_VERSION)})return;
}
var e=document.documentElement;
e.setAttribute('data-entrance','pending');
setTimeout(function(){if(e.getAttribute('data-entrance')==='pending'){e.removeAttribute('data-entrance')}},4000);
}catch(e){}})()`;

/**
 * Marks the document when the app is running installed rather than in a tab.
 *
 * There is a media query for this — `(display-mode: standalone)` — and it is
 * not enough on its own. iOS home screen web apps predate it by years and the
 * ones launched through `apple-mobile-web-app-capable` report themselves only
 * through `navigator.standalone`, so a rule written against the media query
 * alone silently does nothing on exactly the platform this is for. Both are
 * checked here and the answer becomes one attribute, which is also the reason
 * this is a script rather than two copies of every rule.
 *
 * Blocking, in <head>, for the same reason as the theme script above: what it
 * gates is scrolling behaviour, and an attribute that lands after first paint
 * leaves the app's first gesture behaving like a browser tab's.
 */
const standaloneScript = `(function(){try{
if(window.navigator.standalone===true||(window.matchMedia&&window.matchMedia('(display-mode: standalone)').matches)){
document.documentElement.setAttribute('data-display','standalone')}
}catch(e){}})()`;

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
  applicationName: 'Flushes',

  /**
   * The installed app.
   *
   * `capable` prints apple-mobile-web-app-capable, which is how iOS before 16.4
   * is told this may run without browser chrome; 16.4 and later read
   * `display: 'standalone'` out of the manifest instead. Both are shipped
   * because both are still in the field.
   *
   * `statusBarStyle` is the one that matters for how the app looks. Its three
   * values are not three colours, they are two layouts:
   *
   *   default / black     the web view starts BELOW the status bar. iOS owns
   *                       that strip and fills it itself, which is the flat
   *                       band across the top of the tiles.
   *   black-translucent   the web view is the whole screen and the status bar
   *                       is composited over it. The wall runs to the top edge.
   *
   * The cost of the second one is that the clock, the battery and the signal
   * bars are drawn in white and there is no way to ask for anything else — the
   * style is chosen at launch and iOS does not adapt it to what is underneath.
   * On the dark theme's wall that is 18:1. On the light theme's it is about
   * 1.1:1, so the status bar is effectively blank there: the wall running edge
   * to edge was worth more than the clock, and that is a deliberate trade, not
   * an oversight. There was a `.status-shade` element here that bought the
   * contrast back by darkening the top of the light wall with the dark theme's
   * tile; it was removed because the band read as chrome. Reinstating it means
   * a fixed strip of `height: calc(env(safe-area-inset-top) * 1.5)` painting
   * `--dark-wall`, masked to fade out over its bottom third.
   *
   * `title` is the name under the icon; without it iOS uses <title>, which is
   * the per-page one and would put "Plumbing Stats · Flushes" on a home screen
   * if the app happened to be installed from that page.
   */
  appleWebApp: {
    capable: true,
    title: 'Flushes',
    statusBarStyle: 'black-translucent',
  },

  /* iOS turns anything that looks like a phone number into a link, in its own
     blue, ignoring the palette. A feed of flush counts, ordinals and timestamps
     gives it plenty to misread. */
  formatDetection: {
    telephone: false,
  },

  other: {
    // The custom tag the Apple Shortcut checks for.
    'shortcut-version': '2.0',
    // The standards-track spelling of apple-mobile-web-app-capable, which
    // Chrome reads and Next has no first-class field for.
    'mobile-web-app-capable': 'yes',
  },

  /* favicon.png stays first and unqualified — it is what has been served all
     along and what every cached bookmark points at. The two sized entries let a
     browser pick without downscaling a 907px source, and `apple` is the home
     screen icon: full-bleed and opaque, because iOS composites transparency
     onto black and the disc's corners would come out as four dark wedges. */
  icons: {
    icon: [
      { url: '/favicon.png', type: 'image/png' },
      { url: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
      { url: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
    ],
    apple: [{ url: '/apple-touch-icon.png', sizes: '180x180', type: 'image/png' }],
  },
  // `opengraph-image.tsx` beside this file is picked up by filename and is
  // inherited by every route that does not draw its own, so the image is no
  // longer listed here. Its URL arrives relative and Next needs a base to make
  // it absolute — the same reason `profile/[handle]/layout.tsx` sets one — and
  // on the staging deployment this resolves to testing.flushes.app, so the card
  // being tested is the one that build renders.
  metadataBase: new URL(ORIGIN),
  openGraph: {
    title: 'Flushes',
    description: 'The Internet\'s Bathroom. Post your flushes, see who else is in there, and keep every record in your own AT Protocol repo.',
    url: ORIGIN,
    siteName: 'Flushes',
    locale: 'en_US',
    type: 'website',
  },
  // No `images` here either. X falls back to `og:image` when `twitter:image` is
  // absent, which is what the flush and profile cards have always relied on;
  // listing the old JPEG would have left this one card pointing at the
  // pre-redesign art while every other surface moved on.
  twitter: {
    card: 'summary_large_image',
    title: 'Flushes',
    description: 'The Internet\'s Bathroom. Post your flushes, see who else is in there, and keep every record in your own AT Protocol repo.',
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
        <script dangerouslySetInnerHTML={{ __html: standaloneScript }} />
        <script dangerouslySetInnerHTML={{ __html: emojiLiftScript }} />
        <script dangerouslySetInnerHTML={{ __html: entranceScript }} />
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
        {/* Renders nothing. Writes --wall-x / --wall-y on <body> as the
            pointer moves, which globals.css hands to the transform on the tile
            wall and the sparkles sitting on it. Mouse only, never scroll, and
            off under prefers-reduced-motion. */}
        <TileParallax />
        {/* The surface the page floats on. After .glints in the document and
            on the same negative layer, so it paints in front of the tile and
            behind every card — which is what keeps the app's text off the
            water. See the contrast note in the component. */}
        <Waterline />
        <ScrollToTop />
        <AuthProvider>
          <ThemeProvider>
            {/* Inside ThemeProvider so the navigation panel can read both from
                one place. There is no blocking script for this one and none is
                needed: silence is both the default and the safe direction to
                be wrong in for the moment before the effect runs. */}
            <SoundProvider>
              {/* Under both of the above, and that nesting is load-bearing
                  rather than tidy: this provider carries the theme and sound
                  settings to the user's other devices, which it does by
                  reading and driving those two providers. Above them it would
                  have nothing to read. Under AuthProvider for the same reason
                  — the record it syncs lives in the signed-in user's repo. */}
              <PreferencesProvider>
              {/* Owns the full-screen water a landed flush sends over the
                  page, and hands out the trigger. Renders nothing until one
                  runs. */}
              <CascadeProvider>
                {/* Renders nothing. One delegated listener that gives every
                    button in the app a bubble when it is pressed; see the
                    component for how to opt out or ask for a brighter one. */}
                <ButtonSounds />
                <header className="site-header">
                  <NavigationBar />
                </header>
                <main>{children}</main>
                {/* Outside <main>, so it is a sibling of the page rather
                    than part of it: a footer inside the main landmark is
                    announced as page content, and this is site furniture. It
                    sets its own measure — see the module. */}
                <SiteFooter />
                {/* Last inside the providers because it wants the sound
                    preference, and outside <main> because it is not page
                    content — it is a lid over the whole app for a second and
                    a half on a first visit, and renders nothing on every
                    visit after that. */}
                <Entrance />
              </CascadeProvider>
              </PreferencesProvider>
            </SoundProvider>
          </ThemeProvider>
        </AuthProvider>
        <EmojiLift />
        <ServiceWorkerRegistrar />
        <Analytics />
      </body>
    </html>
  );
}