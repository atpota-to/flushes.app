import type { Metadata } from 'next';
import { BOARD_LEAD, BOARD_TITLE } from '@/lib/feedback';

/**
 * A layout that exists only to carry metadata, the same way /settings' and
 * /admin's do: `page.tsx` reads the auth context and writes to a repo, so it is
 * a client component, and a client component cannot export `metadata`.
 *
 * Indexed, unlike those two. The board is public, the same for every visitor,
 * and it is a page somebody might reasonably arrive at from a search for
 * whatever they were about to ask for.
 */
export const metadata: Metadata = {
  title: `${BOARD_TITLE} · Flushes`,
  description: BOARD_LEAD,
};

export default function FeedbackLayout({ children }: { children: React.ReactNode }) {
  return children;
}
