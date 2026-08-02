/**
 * OAuth constants shared between the browser client and the server-rendered
 * metadata route.
 *
 * This deliberately has no `'use client'` directive. Importing a value from a
 * client module into a server route does not give you the value: Next replaces
 * the export with a client reference object, so string interpolation yields
 * `[object Object]`. Keeping these here means both sides get the real string.
 */

/** Where the authorization server sends the user back. */
export const REDIRECT_PATH = '/auth/callback';

/**
 * Hosts allowed to serve client metadata. The metadata document is generated
 * from the request Host header, so this bounds what a Host header can claim.
 */
export function isAllowedHost(hostname: string): boolean {
  return (
    hostname === 'flushes.app' ||
    hostname === 'www.flushes.app' ||
    // Vercel preview deploys, e.g. flushes-git-branch-user.vercel.app
    hostname.endsWith('.vercel.app')
  );
}
