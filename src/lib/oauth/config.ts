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
