/**
 * One flush, at its own address.
 *
 * A server component, and it has to be: the metadata below is what a crawler
 * reads, and a crawler does not run the JavaScript that would fetch the flush
 * client-side. So the record is resolved here, in the first bytes of the
 * response, and the interactive half — reactions, replies, the copy button —
 * is handed to `FlushPageClient` underneath it.
 *
 * The lookup is `getFlushForOg` from `lib/og-data.ts`, unchanged and not
 * reimplemented. It already does exactly what section 9 asks for: normalise the
 * URL segment, resolve handle -> DID, build
 * `at://<did>/im.flushing.right.now/<rkey>`, read the row out of Supabase, fall
 * back to a direct `getRecord` against the author's own PDS when the firehose
 * consumer has not caught up (which is precisely when a fresh permalink gets
 * opened), and return null for a flush `moderateText` hides. Null is a 404 here
 * for the same reason it is a generic card there: the page and its unfurl must
 * not disagree about whether a flush exists.
 *
 * `sanitizeText` is applied on top of that filter, because §0.4 makes it the
 * rule for every row of `flushing_records` on the way out and this page is one
 * more way out. It is idempotent, so running it over already-masked text is
 * belt and braces rather than a second pass with a different result. The call
 * is inside `flushBody` now — which this page reaches for anyway, since it was
 * the one surface printing the stored text with no display rules applied.
 */

import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { flushBody } from '@/lib/flush-text';
import { formatFlushDate } from '@/lib/time-utils';
import { getFlushForOg, ogIdentityLabel, truncateOgText } from '@/lib/og-data';
import { parseAtUri } from '@/lib/types/flush';
import { siteOrigin } from '@/lib/site-url';
import FlushPageClient from './FlushPageClient';

/**
 * A flush's text can change — the composer allows edits — so this is not
 * immutable, but it changes rarely enough that a minute of CDN cache is worth
 * having on a page that gets shared and then opened by everyone at once.
 */
export const revalidate = 60;

/**
 * `generateMetadata` and the page body both need the record, and Next calls
 * them separately, so `getFlushForOg` runs twice per rendered page.
 *
 * `React.cache` is the usual way to memoise across that pair, and it is not
 * available here: the installed React exports it only under the `react-server`
 * condition and `@types/react` 18.2 declares it in `canary.d.ts`, so importing
 * it fails to typecheck. The duplication is small and bounded — `revalidate`
 * above means it happens at most once a minute per URL, the identity half is
 * served out of the ten-minute TTL caches in `pds.ts` on the second call, and
 * what remains is one indexed row lookup. Not worth a second source of truth
 * for the flush; delete this note and wrap the call the day `cache` types
 * cleanly.
 */
const loadFlush = getFlushForOg;

interface FlushPageProps {
  params: Promise<{ handle: string; rkey: string }>;
}

/** Enough of the flush for a title; the rest of the line is the handle. */
const TITLE_TEXT_CODE_POINTS = 80;

export async function generateMetadata(props: FlushPageProps): Promise<Metadata> {
  const params = await props.params;
  const flush = await loadFlush(params.handle, params.rkey);

  // The page below answers 404 for this, and the metadata has to agree: a
  // crawler that gets a confident title for a flush that does not exist will
  // keep the preview long after the 404 is the only thing behind it.
  if (!flush) {
    return {
      title: 'Flush not found · Flushes',
      description: 'There is nothing at that address.',
      robots: { index: false, follow: false },
    };
  }

  const label = ogIdentityLabel(flush.handle, 40);
  // `flushBody` rather than the raw text, so `@dame.is: is flushing` — the
  // stutter the `.is` rule exists to prevent — does not survive into the tab
  // title and the unfurl description. It sanitises, which is what the
  // `sanitizeText` call that was here did.
  const excerpt = truncateOgText(flushBody(flush.text, flush.handle), TITLE_TEXT_CODE_POINTS);
  // A flush with no text is legal — the lexicon requires the field, not
  // characters in it — so the title falls back to naming the author rather than
  // ending in a colon and nothing.
  const title = excerpt ? `${label}: ${excerpt}` : `${label} on Flushes`;
  const date = formatFlushDate(flush.createdAt);
  const description = date
    ? `${label} flushed ${flush.emoji} on ${date}. React and reply on Flushes.`
    : `${label} flushed ${flush.emoji}. React and reply on Flushes.`;

  return {
    /**
     * `opengraph-image.tsx` sits next to this file and Next picks it up by
     * filename, so its URL arrives relative and needs a base to be made
     * absolute. Setting `openGraph.images` here by hand would replace that
     * automatic entry with a worse one — the image route is the card.
     */
    metadataBase: new URL(siteOrigin()),
    title,
    description,
    openGraph: {
      title,
      description,
      type: 'article',
      siteName: 'Flushes',
      // Built from the resolved handle, never from the URL segment: the segment
      // may be a DID, or a handle with an `@` on the front, and a canonical URL
      // assembled out of whatever was typed points crawlers at our domain with
      // an address we did not verify.
      url: permalinkUrl(flush.handle, params.rkey),
      ...(flush.createdAt ? { publishedTime: flush.createdAt } : {}),
    },
    twitter: { card: 'summary_large_image', title, description },
  };
}

export default async function FlushPage(props: FlushPageProps) {
  const params = await props.params;
  const flush = await loadFlush(params.handle, params.rkey);
  if (!flush) notFound();

  // `getFlushForOg` assembled this URI itself, so it parses. The check is here
  // because the type says it might not, and the DID and the rkey are both read
  // out of it below — inventing either would be worse than a 404.
  const parsed = parseAtUri(flush.uri);
  if (!parsed) notFound();

  return (
    <FlushPageClient
      flush={{
        uri: flush.uri,
        authorDid: parsed.repo,
        authorLabel: ogIdentityLabel(flush.handle, 40),
        // `/profile/[handle]` accepts a DID as well as a handle, which is what
        // this can be when no handle verified bidirectionally.
        profileHref: `/profile/${encodeURIComponent(flush.handle)}`,
        permalinkPath: `/flush/${encodeURIComponent(flush.handle)}/${encodeURIComponent(parsed.rkey)}`,
        // Through the same formatter the feed and the profile use. This page
        // used to render the stored text verbatim, so a `.is` author's flush
        // read "is is flushing" here and read correctly on the two surfaces
        // that truncate it. Untruncated: this is the page you open to read the
        // whole thing. `flushBody` sanitises, so the call that was here is not
        // lost.
        text: flushBody(flush.text, flush.handle),
        emoji: flush.emoji,
        createdAt: flush.createdAt,
      }}
      /**
       * The strongRef the reaction and reply writes point at.
       *
       * The cid is deliberately empty. Neither source `getFlushForOg` reads
       * exposes one — the index row's `cid` column is not selected and the PDS
       * response is unwrapped before it gets here — and §3 makes an empty cid a
       * supported input rather than a mistake to work around: `createReaction`
       * and `createReply` resolve it with a single `getRecord` against the
       * flush's own repo, on the write path, where it is needed. Inventing a
       * value here would write a strongRef that points at nothing.
       */
      subject={{ uri: flush.uri, cid: '' }}
    />
  );
}

/**
 * The origin comes from `siteOrigin()` rather than a literal so that the
 * staging deployment's `og:url` points at staging. A configured origin, not the
 * request's Host header: reading headers in `generateMetadata` would opt this
 * route out of the static rendering that `revalidate` above exists for, and
 * this is the page that gets shared once and opened by everyone at once.
 */
function permalinkUrl(handle: string, rkey: string): string {
  return `${siteOrigin()}/flush/${encodeURIComponent(handle)}/${encodeURIComponent(rkey)}`;
}

