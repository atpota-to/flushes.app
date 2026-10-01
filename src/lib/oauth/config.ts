/**
 * OAuth constants shared between the browser client and the server-rendered
 * metadata route.
 *
 * This deliberately has no `'use client'` directive. Importing a value from a
 * client module into a server route does not give you the value: Next replaces
 * the export with a client reference object, so string interpolation yields
 * `[object Object]`. Keeping these here means both sides get the real string.
 *
 * The set of hosts allowed to serve client metadata used to live here too. It
 * moved to `src/lib/site-url.ts`, because it is not an OAuth fact: the same
 * list decides what `robots.txt` says and what origin the canonical URLs and
 * OG cards are built from. One list, three consumers.
 */

/** Where the authorization server sends the user back. */
export const REDIRECT_PATH = '/auth/callback';

/**
 * Where the iOS app's client metadata is served, relative to the origin.
 *
 * The app is a different OAuth client from the website, not the same one on a
 * smaller screen: it cannot receive a redirect to an https page, so it declares
 * `application_type: native` and a private-use URI scheme instead. A client id
 * is the URL of its metadata document, so a second document is a second client.
 * See `src/app/oauth-client-metadata-ios.json/route.ts`.
 */
export const NATIVE_CLIENT_METADATA_PATH = '/oauth-client-metadata-ios.json';

/** The path half of the iOS app's redirect URI. */
export const NATIVE_REDIRECT_PATH = '/oauth/callback';

/**
 * The private-use URI scheme a native client on this host may redirect to.
 *
 * The atproto OAuth profile requires the scheme to be the client id's
 * hostname in reverse-domain order, so `flushes.app` gives `app.flushes` and
 * `testing.flushes.app` gives `app.flushes.testing`. RFC 8252 adds that only a
 * single slash follows the scheme, which is why the redirect URI is written
 * `app.flushes:/oauth/callback` and not `app.flushes://oauth/callback`.
 */
export function nativeRedirectScheme(hostname: string): string {
  return hostname.toLowerCase().split('.').reverse().join('.');
}
