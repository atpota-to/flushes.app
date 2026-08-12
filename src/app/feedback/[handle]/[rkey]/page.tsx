/**
 * One suggestion, at its own address.
 *
 * A server component, and it has to be: the metadata below is what a crawler
 * reads when somebody shares a link to a suggestion, and a crawler does not run
 * the JavaScript that would fetch it client-side. So the record is resolved
 * here, and the interactive half — votes, replies, the composer — is handed to
 * `FeedbackThread` underneath.
 *
 * The address is `/feedback/<handle>/<rkey>`, mirroring `/flush/<handle>/<rkey>`
 * and for the same reasons: a handle is what a person would read out loud, and
 * the DID is accepted in the same position so a link keeps working after
 * somebody changes their handle.
 *
 * Resolution is deliberately narrow. The handle is resolved to a DID, the URI
 * is built here rather than taken from anywhere, and `loadDiscussion` then
 * refuses anything not filed on this site's own board. Without that last check
 * this route would render an arbitrary `app.userinput.discussion` from an
 * arbitrary repo under this site's chrome, which is a thing anybody could
 * arrange by writing one record and sharing a URL.
 */

import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import FeedbackThread from '@/components/FeedbackThread';
import { moderateText } from '@/lib/content-filter';
import { BOARD_TITLE } from '@/lib/feedback';
import { loadDiscussion, loadSpace } from '@/lib/feedback-server';
import { resolveHandleToDid } from '@/lib/pds';
import type { Discussion } from '@/lib/userinput';

/**
 * A suggestion's title does not change — this app writes no edits — but its
 * status and reply count do, and both are in the description. A minute of CDN
 * cache on a page that gets shared and then opened by everybody at once is
 * worth having; the live copy the reader sees is fetched by the client half
 * regardless.
 */
export const revalidate = 60;

interface PageProps {
  params: Promise<{ handle: string; rkey: string }>;
}

/** Enough of the body for a description without spilling into the card. */
const DESCRIPTION_LENGTH = 160;

/**
 * The record for a `/feedback/<handle>/<rkey>` address, or null.
 *
 * Called twice per rendered page — once by `generateMetadata` and once by the
 * body — because Next calls them separately and `React.cache` is not usable
 * here: the installed React exports it only under the `react-server` condition
 * and `@types/react` 18.2 declares it in `canary.d.ts`, so importing it fails
 * to typecheck. The flush permalink has the same note and makes the same trade.
 * The duplication is bounded by `revalidate` above, and the identity half is
 * served out of the ten-minute caches in `lib/pds.ts` on the second call.
 */
async function loadSuggestion(handle: string, rkey: string): Promise<Discussion | null> {
  const signal = AbortSignal.timeout(8000);

  const identifier = decodeURIComponent(handle).replace(/^@/, '');
  const did = identifier.startsWith('did:')
    ? identifier
    : await resolveHandleToDid(identifier, signal);
  if (!did) return null;

  const space = await loadSpace(signal);
  if (!space.ok || !space.space) return null;

  return loadDiscussion(space.space, did, decodeURIComponent(rkey), signal);
}

export async function generateMetadata(props: PageProps): Promise<Metadata> {
  const params = await props.params;
  const discussion = await loadSuggestion(params.handle, params.rkey);

  // The page below answers 404 for this and the metadata has to agree: a
  // crawler given a confident title for a suggestion that does not exist keeps
  // the preview long after the 404 is the only thing behind it.
  if (!discussion) {
    return {
      title: `Not found · ${BOARD_TITLE} · Flushes`,
      description: 'There is nothing at that address.',
      robots: { index: false, follow: false },
    };
  }

  // The same content filter the board applies, because this is one more way
  // out. A title it hides is a page that 404s below, so the metadata says so
  // rather than describing a page nobody will be served.
  const title = moderateText(discussion.title);
  if (title === null) {
    return {
      title: `Not found · ${BOARD_TITLE} · Flushes`,
      description: 'There is nothing at that address.',
      robots: { index: false, follow: false },
    };
  }

  const body = discussion.body === null ? null : moderateText(discussion.body);
  const description = body
    ? body.length > DESCRIPTION_LENGTH
      ? `${body.slice(0, DESCRIPTION_LENGTH).trimEnd()}…`
      : body
    : `A suggestion on the Flushes feedback board.`;

  return {
    title: `${title} · ${BOARD_TITLE} · Flushes`,
    description,
    openGraph: { title, description },
  };
}

export default async function FeedbackDiscussionPage(props: PageProps) {
  const params = await props.params;
  const discussion = await loadSuggestion(params.handle, params.rkey);
  if (!discussion) notFound();

  // The URI the server resolved, handed down rather than rebuilt from the
  // params: the client half then asks about exactly the record this page found,
  // and a handle that resolves to one DID here and a different one a moment
  // later cannot make the two halves disagree about what they are showing.
  return <FeedbackThread uri={discussion.uri} />;
}
