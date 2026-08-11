/**
 * DID -> the https origin of that repo's personal data server.
 *
 * One caller: the profile page, which crawls a person's whole
 * `im.flushing.right.now` collection straight from their PDS and needs to know
 * which host that is before it can start.
 *
 * That page used to ask plc.directory itself, from the browser, and threw on
 * any non-ok response. plc.directory does not serve did:web at all, so every
 * self-hosted account had a profile page that resolved its own handle, printed
 * a header, and then failed — taking the record crawl, the roll-up, the
 * contribution chart and the emoji stats down with it, because all four hang
 * off the same try block. The same reasoning already sits in two doc comments
 * in this codebase (`/api/bluesky/profile` and `auth-context`) about a
 * different lookup: reading DID documents from the browser is worse on both
 * CORS and DID-method coverage. This is the third caller to learn it.
 *
 * `resolvePdsEndpoint` is the answer to all of it. It reads the standard DID
 * document for did:plc and did:web alike, takes the endpoint from the
 * `#atproto_pds` service entry rather than from whatever the document happens
 * to list first, and holds the result to the same address rules as every other
 * outbound request in `src/lib/pds.ts` — which matters more here than usual,
 * since the DID arrives from the URL bar and `did:web:` lets its owner choose
 * the host we would otherwise connect to.
 *
 * A GET rather than a POST, unlike the sibling profile route. The question is
 * idempotent and the answer is shared by every visitor to that profile, so it
 * can be cached; the profile route is a POST only because it predates that
 * observation.
 */

import { NextRequest, NextResponse } from 'next/server';
import { resolvePdsEndpoint } from '@/lib/pds';

/**
 * A DID's PDS moves roughly never, but it does move — migration between
 * hosting providers is a thing atproto is built to allow. An hour of CDN cache
 * with a day of stale-while-revalidate keeps the crawl's first hop off this
 * function almost always, without pinning a moved repo to a dead host for
 * longer than a reader would forgive.
 */
const CACHE_CONTROL = 'public, s-maxage=3600, stale-while-revalidate=86400';

/** Long enough for a cold plc.directory, short enough not to hold the lambda. */
const DEADLINE_MS = 5000;

export async function GET(request: NextRequest) {
  const did = request.nextUrl.searchParams.get('did') || '';

  // Same shape check as `/api/bluesky/profile`. Anything more specific belongs
  // in `resolvePdsEndpoint`, which is where the per-method parsing lives.
  if (!did.startsWith('did:') || did.length > 256) {
    return NextResponse.json(
      { error: 'Expected a DID' },
      { status: 400, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), DEADLINE_MS);

  try {
    const endpoint = await resolvePdsEndpoint(did, controller.signal);

    if (endpoint === null) {
      // Either the DID is not there, or it advertises no PDS we are willing to
      // talk to. Both are answers about the DID rather than failures of ours,
      // but they are not worth an hour of CDN cache: `resolvePdsEndpoint` has
      // its own short negative TTL and deliberately does not cache a failure to
      // ask, and re-caching that decision here would undo it.
      return NextResponse.json(
        { error: 'No personal data server found for that DID' },
        { status: 404, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    return NextResponse.json({ did, endpoint }, { headers: { 'Cache-Control': CACHE_CONTROL } });
  } catch {
    // The deadline firing lands here. Transient by definition, so it must not
    // be cached as an answer.
    return NextResponse.json(
      { error: 'Could not reach the directory' },
      { status: 502, headers: { 'Cache-Control': 'no-store' } },
    );
  } finally {
    clearTimeout(timeout);
  }
}
