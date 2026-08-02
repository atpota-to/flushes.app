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
        <link rel="stylesheet" href="https://use.typekit.net/gik3riw.css" />
      </head>
      <body>
        <AuthProvider>
          <ThemeProvider>
            <header className="site-header">
              <NavigationBar />
            </header>
            <main>{children}</main>
          </ThemeProvider>
        </AuthProvider>
        <Analytics />
      </body>
    </html>
  );
}