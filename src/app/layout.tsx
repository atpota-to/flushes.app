import type { Metadata } from 'next';
import './globals.css';
/* Side-effect import, so the status-screen styles land in the always-loaded
   chunk. not-found.tsx, error.tsx and loading.tsx are the only importers of
   this module, and a 404 for an unmatched URL renders not-found.tsx inside
   whichever route tree matched — picking up that route's CSS, not this
   module's chunk. Without this the 404 and error screens render unstyled. */
import '@/components/Skeleton.module.css';
import { AuthProvider } from '@/lib/auth-context';
import { ThemeProvider, THEME_STORAGE_KEY } from '@/lib/theme-context';
import NavigationBar from '@/components/NavigationBar';
import EmojiLift from '@/components/EmojiLift';
import { EMOJI_LIFT_STORAGE_KEY } from '@/lib/emoji-lift';
import { Analytics } from "@vercel/analytics/react"

/**
 * Applies the stored theme before first paint.
 *
 * "system" is the absence of data-theme (globals.css handles it via
 * prefers-color-scheme), so this only sets the attribute for an explicit
 * choice. Runs synchronously in <head>, ahead of any rendering, which is what
 * stops the wrong-theme flash that the provider's effect could not prevent.
 */
const themeScript = `(function(){try{var t=localStorage.getItem(${JSON.stringify(
  THEME_STORAGE_KEY,
)});if(t==='light'||t==='dark'){document.documentElement.setAttribute('data-theme',t)}}catch(e){}})()`;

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
            at z-index -1 with the wall itself. Decorative only. */}
        <div className="glints" aria-hidden="true">
          <span style={{ left: '12%', top: '18%' }}>✦</span>
          <span style={{ left: '82%', top: '12%', animationDelay: '1.3s' }}>✦</span>
          <span style={{ left: '68%', top: '58%', animationDelay: '2.5s', fontSize: '12px' }}>✦</span>
          <span style={{ left: '22%', top: '76%', animationDelay: '3.4s' }}>✦</span>
          <span style={{ left: '90%', top: '40%', animationDelay: '0.6s', fontSize: '11px' }}>✦</span>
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