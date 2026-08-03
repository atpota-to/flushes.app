/**
 * The one string the write path and the UI have to agree on, with no
 * dependencies attached to it.
 *
 * This lives apart from `src/lib/api-client.ts` for one reason: bundle size.
 * `api-client.ts` imports `@atproto/oauth-client-browser` and `@atproto/api` at
 * module scope, so a component doing `import { SCOPE_UPGRADE_REQUIRED } from
 * '@/lib/api-client'` pulls the entire AT Protocol SDK into whatever route
 * renders it. `ReactionBar` is rendered by the home page, which is how the
 * feed's First Load JS went from 108 kB to 241 kB — while the four
 * `await import('@/lib/api-client')` call sites on that same page exist
 * precisely to keep the SDK out of the initial bundle. The constant is a
 * fourteen-character string; it has no business dragging 130 kB behind it.
 *
 * `api-client.ts` re-exports this, so §3's "an exported constant, not a string
 * literal to retype" still holds and there is still exactly one definition.
 * Components import it from here; the write functions that throw it stay behind
 * the dynamic imports.
 */

/**
 * Thrown (as a plain `Error` with exactly this message) when a write is
 * refused because the session predates the wider scope.
 *
 * `src/lib/oauth/scopes.ts` gained `repo:im.flushing.reaction` and
 * `repo:im.flushing.reply`, but a grant is fixed at authorization time — every
 * session issued before that change carries the old, flush-only scope, and
 * refreshing it does not widen it. Those users are signed in and look fine
 * right up until their first reaction, which the PDS rejects. The only fix is
 * a fresh authorization, so the UI turns this message into "Sign out and back
 * in to enable reactions" rather than showing a raw XRPC error.
 */
export const SCOPE_UPGRADE_REQUIRED = 'SCOPE_UPGRADE_REQUIRED';
