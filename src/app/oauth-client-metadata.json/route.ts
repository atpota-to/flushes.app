/**
 * Dynamic OAuth client metadata.
 *
 * The OAuth spec ties `client_id` to the URL the metadata document is served
 * from, so this is generated per-request from the incoming Host header rather
 * than baking in a single origin. That is what lets sign-in work on
 * `testing.flushes.app` and on preview deploys; the previous static
 * `public/oauth-client-metadata.json` hardcoded `https://flushes.app`, so every
 * non-production origin failed the `redirect_uri` check. Localhost uses the
 * loopback client id instead — see `src/lib/oauth/client.ts`.
 *
 * Note that `SITE_ORIGIN` is deliberately *not* consulted here. This document
 * describes the client that is asking for authorization right now, and that
 * client is whichever origin the browser is on. Reading a configured origin
 * instead would hand a staging visitor production's `client_id`, and the
 * authorization server would refuse the mismatched `redirect_uri`.
 *
 * This replaces the static file, which also declared `authorization_endpoint`,
 * `token_endpoint` and `issuer` pinned to `https://bsky.social`. Those are
 * RFC 8414 *authorization server* fields that have no meaning in an RFC 7591
 * *client* document, and pinning them to bsky.social contradicted the app's
 * support for third-party PDSes, whose endpoints are discovered per-user at
 * runtime. A lenient authorization server ignores them; a strict one rejects
 * the document and every sign-in on that PDS fails opaquely.
 */

import { NextResponse } from 'next/server';
import { SCOPE } from '@/lib/oauth/scopes';
// Imported from `config`, not `client`: `client.ts` is a `'use client'` module,
// and importing a value from one of those into a server route hands back a
// client reference object rather than the string, so the redirect_uri would
// serialize as "https://flushes.app[object Object]".
import { REDIRECT_PATH } from '@/lib/oauth/config';
import { isAllowedHost } from '@/lib/site-url';

/*
 * The default Node runtime, since Next 16 deprecated the edge one. This handler
 * reads two request headers and returns JSON, so it never needed either
 * runtime's particulars; edge was chosen for the latency, and this document is
 * fetched once per sign-in by an authorization server rather than by a browser
 * on a hot path. Edge also disabled static generation for the route, which
 * `force-dynamic` below asks for anyway.
 */
export const dynamic = 'force-dynamic';

export async function GET(request: Request): Promise<Response> {
  const url = new URL(request.url);
  const host = request.headers.get('host') || url.host;
  const hostname = host.split(':')[0];

  if (!isAllowedHost(hostname)) {
    return new NextResponse('Unknown host', { status: 400 });
  }

  const proto =
    request.headers.get('x-forwarded-proto') || url.protocol.replace(':', '');
  const origin = `${proto}://${host}`;

  const metadata = {
    client_id: `${origin}/oauth-client-metadata.json`,
    client_name: 'Flushes',
    client_uri: origin,
    // Must be a file that actually exists: the authorization server renders it
    // on the consent screen. The old metadata pointed at /logo.png, which has
    // never been in public/, so users approving write access to their repo saw
    // a broken image.
    logo_uri: `${origin}/flushes-logo-tp.png`,
    redirect_uris: [`${origin}${REDIRECT_PATH}`],
    scope: SCOPE,
    grant_types: ['authorization_code', 'refresh_token'],
    response_types: ['code'],
    token_endpoint_auth_method: 'none',
    application_type: 'web',
    dpop_bound_access_tokens: true,
  };

  return NextResponse.json(metadata, {
    headers: {
      'Cache-Control': 'public, max-age=300',
      'Access-Control-Allow-Origin': '*',
    },
  });
}
