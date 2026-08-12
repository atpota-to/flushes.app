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
  title: 'Shortcut · Flushes',
  description:
    'Flush from the Home Screen, or from anything that can make an HTTP request. The record is written to your own repository.',
  openGraph: {
    title: 'Shortcut · Flushes',
    description:
      'Flush from the Home Screen, or from anything that can make an HTTP request. The record is written to your own repository.',
    siteName: 'Flushes',
    url: `${siteOrigin()}/shortcut`,
  },
};

export default function ShortcutLayout({ children }: { children: React.ReactNode }) {
  return children;
}
