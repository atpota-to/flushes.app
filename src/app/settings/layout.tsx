import type { Metadata } from 'next';

/**
 * A layout that exists only to carry metadata, the same way /admin's does.
 *
 * `page.tsx` reads three contexts and writes to a repo, so it is a client
 * component, and a client component cannot export `metadata`.
 *
 * `noindex` because there is nothing here for a search engine: every visitor
 * sees a different page, and the settings of a signed-out one are whatever
 * their browser happens to be holding.
 */
export const metadata: Metadata = {
  title: 'Settings · Flushes',
  description:
    'Which emoji Flushes offers you, what a swipe leaves, and how the site looks and sounds.',
  robots: { index: false, follow: false },
};

export default function SettingsLayout({ children }: { children: React.ReactNode }) {
  return children;
}
