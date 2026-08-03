import type { Metadata } from 'next';
import './globals.css';
/* Side-effect import, so the status-screen styles land in the always-loaded
   chunk. not-found.tsx, error.tsx and loading.tsx are the only importers of
   this module, and a 404 for an unmatched URL renders not-found.tsx inside
   whichever route tree matched — picking up that route's CSS, not this
   module's chunk. Without this the 404 and error screens render unstyled. */
import '@/components/Skeleton.module.css';
import { AuthProvider } from '@/lib/auth-context';
import { ThemeProvider, THEME_STORAGE_KEY, DEFAULT_THEME } from '@/lib/theme-context';
import NavigationBar from '@/components/NavigationBar';
import EmojiLift from '@/components/EmojiLift';
import { EMOJI_LIFT_STORAGE_KEY } from '@/lib/emoji-lift';
import { Analytics } from "@vercel/analytics/react"

/**
 * Applies the stored theme before first paint.
 *
 * Always stamps the attribute, falling back to light — there is no "system"
 * any more, so an unset data-theme is a state the palette should never be left
 * in. Anything other than the two live values (including a 'system' left in
 * storage from before the option was removed) resolves to the default. Runs
 * synchronously in <head>, ahead of any rendering, which is what stops the
 * wrong-theme flash that the provider's effect could not prevent.
 */
const themeScript = `(function(){try{var t=localStorage.getItem(${JSON.stringify(
  THEME_STORAGE_KEY,
)});document.documentElement.setAttribute('data-theme',t==='dark'?'dark':${JSON.stringify(
  DEFAULT_THEME,
)})}catch(e){document.documentElement.setAttribute('data-theme',${JSON.stringify(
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

export const metadata: Metadata = {
  title: "Flushes",
  description: 'The world\'s first decentralized social media app for sharing the most universal human experience. Post your flushes and connect with other bathroom enjoyers.',
  // Add the custom shortcut-version meta tag
  other: {
    'shortcut-version': '1.0',
  },
  icons: {
    icon: '/favicon.png',
  },
  openGraph: {
    title: 'Flushes',
    description: 'The world\'s first decentralized social media app for sharing the most universal human experience. Post your flushes and connect with other bathroom enjoyers.',
    url: 'https://flushes.app',
    siteName: 'Flushes',
    images: [
      {
        url: 'https://flushes.app/og-image.jpg',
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
    description: 'The world\'s first decentralized social media app for sharing the most universal human experience. Post your flushes and connect with other bathroom enjoyers.',
    images: ['https://flushes.app/og-image.jpg'],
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
        <AuthProvider>
          <ThemeProvider>
            <header className="site-header">
              <NavigationBar />
            </header>
            <main>{children}</main>
          </ThemeProvider>
        </AuthProvider>
        <EmojiLift />
        <Analytics />
      </body>
    </html>
  );
}