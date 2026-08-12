import type { Metadata } from 'next';
import { siteOrigin } from '@/lib/site-url';

/**
 * A layout that exists only to carry metadata, the same way /settings' does.
 *
 * `page.tsx` is a client component, and a client component cannot export
 * `metadata`. Without this the page inherited the root layout's title,
 * description AND `og:url` — so pasting this address into Bluesky or Slack
 * unfurled as a link to the home page, under the home page's name.
 */
export const metadata: Metadata = {
  title: 'Sign in · Flushes',
  description:
    'Sign in with your Atmosphere account. Flushes writes to your own repository and never holds a password.',
  openGraph: {
    title: 'Sign in · Flushes',
    description:
      'Sign in with your Atmosphere account. Flushes writes to your own repository and never holds a password.',
    siteName: 'Flushes',
    url: `${siteOrigin()}/login`,
  },
};

export default function LoginLayout({ children }: { children: React.ReactNode }) {
  return children;
}
