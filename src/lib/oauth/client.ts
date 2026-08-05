'use client';

/**
 * Lazy singleton for the BrowserOAuthClient.
 *
 * Production serves its client metadata from `/oauth-client-metadata.json`,
 * generated per-request from the Host header (see
 * `src/app/oauth-client-metadata.json/route.ts`) so the same build works on
 * flushes.app, on testing.flushes.app, and on Vercel preview deploys.
 * Previously this file hardcoded
 * `client_id: "https://flushes.app/oauth-client-metadata.json"`, which meant
 * the authorization server rejected the `redirect_uri` anywhere but
 * production — sign-in could only ever be exercised by shipping.
 *
 * Everything here is built from `window.location.origin`, so the two halves
 * cannot drift: the metadata this client claims and the document the
 * authorization server fetches are derived from the same origin. Sessions are
 * therefore per-origin as well — the OAuth store is IndexedDB, which is scoped
 * to the origin — so signing in on staging does not sign you in on production
 * and vice versa. That is the correct behaviour, since the two are different
 * OAuth clients holding separately-granted tokens.
 *
 * Development uses the loopback client id the spec provides for localhost, so
 * no tunnel is needed for the authorization server to fetch metadata. Note
 * that the loopback client id carries its scope inside the id itself, so SCOPE
 * has to be threaded in there too or the request would fail the PAR subset
 * check on localhost only.
 *
 * BrowserOAuthClient touches IndexedDB and crypto.subtle at module load, so
 * the package is imported dynamically at call time and the `BrowserOAuthClient`
 * symbol here is `import type` only (erased at compile time). That keeps the
 * server bundle from ever evaluating it.
 */

import type { BrowserOAuthClient } from '@atproto/oauth-client-browser';
import { SCOPE } from './scopes';
import { REDIRECT_PATH } from './config';
import { isAllowedHost } from '@/lib/site-url';

let client: BrowserOAuthClient | null = null;
let pending: Promise<BrowserOAuthClient> | null = null;

/**
 * Module-level event bus. BrowserOAuthClient surfaces session lifecycle through
 * `onDelete` / `onUpdate` hooks (it dropped the older `addEventListener` API in
 * 0.4). Forward those into an EventTarget so React can subscribe normally.
 * EventTarget is a global in Node 18+, so this is safe server-side.
 */
const events = new EventTarget();

export function getOauthEvents(): EventTarget {
  return events;
}

function isLoopback(hostname: string): boolean {
  return (
    hostname === 'localhost' ||
    hostname === '127.0.0.1' ||
    hostname === '[::1]' ||
    hostname === '::1'
  );
}

export async function getOauthClient(): Promise<BrowserOAuthClient> {
  if (typeof window === 'undefined') {
    throw new Error('getOauthClient() is browser-only');
  }
  if (client) return client;
  if (pending) return pending;

  pending = (async () => {
    const [{ BrowserOAuthClient: Ctor }, oauthTypes] = await Promise.all([
      import('@atproto/oauth-client-browser'),
      import('@atproto/oauth-types'),
    ]);

    const origin = window.location.origin;

    const hooks = {
      onDelete: (sub: string, cause?: unknown) => {
        events.dispatchEvent(
          new CustomEvent('deleted', { detail: { sub, cause } }),
        );
      },
      onUpdate: (sub: string, session: unknown) => {
        events.dispatchEvent(
          new CustomEvent('updated', { detail: { sub, session } }),
        );
      },
    };

    if (isLoopback(window.location.hostname)) {
      // The loopback redirect_uri must use the IP form, not `localhost`; the
      // library enforces this and will redirect the page if you get it wrong.
      const { hostname, port } = window.location;
      const host = hostname === 'localhost' ? '127.0.0.1' : hostname;
      const clientId = oauthTypes.buildAtprotoLoopbackClientId({
        scope: SCOPE,
        redirect_uris: [
          `http://${host}${port ? `:${port}` : ''}${REDIRECT_PATH}`,
        ],
      });
      client = new Ctor({
        clientMetadata: oauthTypes.atprotoLoopbackClientMetadata(clientId),
        handleResolver: 'https://public.api.bsky.app',
        responseMode: 'fragment',
        ...hooks,
      });
    } else {
      // Fail here, with the host named, rather than three redirects later.
      // `/oauth-client-metadata.json` only answers for hosts on the allowlist,
      // so on any other origin the authorization server's fetch of our metadata
      // 400s and the user is left with whatever generic message the PDS chose to
      // render. This message reaches the login form directly, which is where
      // someone bringing up a new domain will actually be looking.
      if (!isAllowedHost(window.location.hostname)) {
        throw new Error(
          `Sign-in is not configured for ${window.location.host}. Add it to ALLOWED_HOSTS in src/lib/site-url.ts, or use 127.0.0.1 for local development.`,
        );
      }
      client = new Ctor({
        clientMetadata: {
          client_id: `${origin}/oauth-client-metadata.json`,
          client_name: 'Flushes',
          client_uri: origin,
          logo_uri: `${origin}/flushes-logo-tp.png`,
          redirect_uris: [`${origin}${REDIRECT_PATH}`],
          scope: SCOPE,
          grant_types: ['authorization_code', 'refresh_token'],
          response_types: ['code'],
          token_endpoint_auth_method: 'none',
          application_type: 'web',
          dpop_bound_access_tokens: true,
        },
        handleResolver: 'https://public.api.bsky.app',
        responseMode: 'fragment',
        ...hooks,
      });
    }

    return client;
  })();

  // If initialization rejects (dynamic import failure, offline, blocked
  // metadata fetch), clear the cached promise so the next call retries from
  // scratch. Without this one transient failure pins a rejected promise here
  // and breaks sign-in for the rest of the tab's life. The side-effect catch
  // doesn't alter the promise callers receive.
  pending.catch(() => {
    pending = null;
  });

  return pending;
}

/**
 * Restore an existing session or complete a pending callback.
 * Returns null when there is neither.
 */
export async function initializeOAuthClient() {
  if (typeof window === 'undefined') return null;
  const c = await getOauthClient();
  const result = await c.init();
  if (result && 'session' in result && result.session) {
    return {
      session: result.session,
      state: 'state' in result ? result.state : null,
    };
  }
  return null;
}

/**
 * Begin the OAuth flow. Resolves by navigating away to the user's PDS, so
 * nothing after the await runs on success.
 *
 * `input` is a handle, a DID, or a PDS URL. The resolver branches on
 * `isAtprotoDid` before it tries anything else, so handing it the `sub` of a
 * session already in hand skips handle resolution entirely — which is what the
 * re-authorization path in /settings does, since it knows exactly whose grant
 * it is trying to widen and a handle is a claim that can have moved since.
 *
 * `returnTo` is carried through the redirect as the OAuth request's app state:
 * the client stores it locally against the state nonce before navigating and
 * hands it back from `init()` on the way in. It never travels through the
 * authorization server, and it is not read from the returning URL, so it is
 * this app's own value coming back rather than anything a redirect could
 * supply. The callback screen still validates it before navigating; see there.
 */
export async function signIn(input: string, options?: { returnTo?: string }) {
  const c = await getOauthClient();
  await c.signIn(input, {
    scope: SCOPE,
    ...(options?.returnTo ? { state: options.returnTo } : {}),
  });
}

export async function restoreSession(did: string) {
  const c = await getOauthClient();
  return c.restore(did);
}

/**
 * Revoke a session at the authorization server and drop it locally.
 *
 * The previous implementation removed eight localStorage keys belonging to a
 * hand-rolled auth path that no longer runs, never revoked anything, and left
 * the real session in the OAuth client's IndexedDB store — so the next page
 * load silently restored it and the user was signed back in. `revoke()` both
 * calls the revocation endpoint and deletes the local store entry.
 */
export async function signOut(did: string) {
  const c = await getOauthClient();
  await c.revoke(did);
}
