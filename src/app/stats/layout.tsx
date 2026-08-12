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
  title: 'Stats · Flushes',
  description:
    'How much the Internet\'s Bathroom has been used: totals, the busiest days and hours, and who has flushed the most.',
  openGraph: {
    title: 'Stats · Flushes',
    description:
      'How much the Internet\'s Bathroom has been used: totals, the busiest days and hours, and who has flushed the most.',
    siteName: 'Flushes',
    url: `${siteOrigin()}/stats`,
  },
};

export default function StatsLayout({ children }: { children: React.ReactNode }) {
  return children;
}
