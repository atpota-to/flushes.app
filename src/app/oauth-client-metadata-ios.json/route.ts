/**
 * OAuth client metadata for the iOS app.
 *
 * The website's document at `/oauth-client-metadata.json` describes a web
 * client: its redirect URI is an https page on this origin. A native app
 * cannot receive that redirect, so it is a second OAuth client with its own
 * document, and the authorization server tells the two apart by which document
 * the `client_id` points at.
 *
 * Three fields differ from the web client and each is required by the atproto
 * OAuth profile for a native client:
 *
 *   application_type  `native`
 *   redirect_uris     a private-use URI scheme, the client id's hostname in
 *                     reverse-domain order, followed by a single slash
 *                     (RFC 8252 §7.1): `app.flushes:/oauth/callback`
 *   client_name       says which app is asking, since a person approving
 *                     access should be able to tell the app from the site
 *
 * Everything else is the web client's: the same `SCOPE`, the same public-client
 * auth method (`none`), the same DPoP binding. The app writes the same records
 * to the same collections, so it asks for the same grant.
 *
 * Built from the Host header for the same reason the web document is: the
 * client id has to be the URL this was fetched from, and the redirect scheme is
 * derived from that hostname. The allowlist that bounds what a Host header may
 * claim is shared with the web document.
 */

import { NextResponse } from 'next/server';
import { SCOPE } from '@/lib/oauth/scopes';
import {
  NATIVE_CLIENT_METADATA_PATH,
  NATIVE_REDIRECT_PATH,
  nativeRedirectScheme,
} from '@/lib/oauth/config';
import { isAllowedHost } from '@/lib/site-url';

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
    client_id: `${origin}${NATIVE_CLIENT_METADATA_PATH}`,
    client_name: 'Flushes for iOS',
    client_uri: origin,
    logo_uri: `${origin}/flushes-logo-tp.png`,
    redirect_uris: [`${nativeRedirectScheme(hostname)}:${NATIVE_REDIRECT_PATH}`],
    scope: SCOPE,
    grant_types: ['authorization_code', 'refresh_token'],
    response_types: ['code'],
    token_endpoint_auth_method: 'none',
    application_type: 'native',
    dpop_bound_access_tokens: true,
  };

  return NextResponse.json(metadata, {
    headers: {
      'Cache-Control': 'public, max-age=300',
      'Access-Control-Allow-Origin': '*',
    },
  });
}
