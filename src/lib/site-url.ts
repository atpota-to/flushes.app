/**
 * Which origins this app may be served from, and which one this deployment is.
 *
 * Flushes runs on more than one origin: production at `flushes.app`, a staging
 * copy at `testing.flushes.app`, and Vercel's per-branch preview deploys. Three
 * separate things need an answer about the origin, and they need two different
 * answers:
 *
 *   1. The OAuth client metadata document. Its `client_id` and `redirect_uris`
 *      have to match the origin the browser is actually on, or the user's
 *      authorization server rejects the request. That one reads the request's
 *      Host header — it must, because the document is only valid for the origin
 *      it was fetched from — and `isAllowedHost` below is what bounds the set of
 *      things a Host header is allowed to claim.
 *
 *   2. `metadataBase` and the canonical `og:url` on the server-rendered pages.
 *
 *   3. `robots.txt`, which must not let the staging copy compete with
 *      production in search results.
 *
 * The last two read `SITE_ORIGIN` rather than the Host header, because calling
 * `headers()` inside `generateMetadata` opts the route out of static rendering,
 * and `/flush/[handle]/[rkey]` is precisely the page that gets shared once and
 * then opened by everybody at the same time. An environment variable costs one
 * setting per deployment and keeps the CDN cache.
 */

/** The canonical origin. Everything durable and user-facing points here. */
export const PRODUCTION_ORIGIN = 'https://flushes.app';

/** The staging copy: same build, same code, its own OAuth client id. */
export const TESTING_ORIGIN = 'https://testing.flushes.app';

/**
 * Hosts this app answers to, beyond the `*.vercel.app` deployment URLs.
 *
 * Named literally rather than matched as `*.flushes.app`. A wildcard would let
 * any subdomain that ever ends up pointing somewhere else — an abandoned CNAME,
 * a subdomain handed to a third-party service — mint a `client_id` under our
 * name and collect authorization codes with it. Adding a real one here is a
 * one-line change; that is the right amount of friction for it.
 */
const ALLOWED_HOSTS = new Set([
  'flushes.app',
  'www.flushes.app',
  'testing.flushes.app',
]);

/**
 * Whether a hostname is one of ours.
 *
 * Host headers are case-insensitive, so this normalizes before comparing —
 * `TESTING.Flushes.app` is the same deployment and should not fail the check.
 */
export function isAllowedHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  return (
    ALLOWED_HOSTS.has(host) ||
    // Vercel preview deploys, e.g. flushes-git-branch-user.vercel.app
    host.endsWith('.vercel.app')
  );
}

/**
 * The origin this deployment considers itself to be at.
 *
 * Set `SITE_ORIGIN` on the staging deployment; leave it unset in production.
 * Anything unset, unparseable, non-https, or not in the allowlist above falls
 * back to production — which is both the behaviour before this existed and the
 * safe direction to fail. A staging deploy that forgot the variable renders
 * production URLs; a typo'd one would otherwise render URLs pointing at
 * nothing, and a metadataBase that does not resolve breaks every unfurl on the
 * site rather than just being slightly wrong.
 *
 * Server-only, deliberately: no `NEXT_PUBLIC_` prefix, so a client component
 * that called this would get `undefined` from `process.env` and quietly receive
 * the production origin. The one place the browser needs to know its own origin
 * is the OAuth client, and that reads `window.location.origin` directly.
 */
export function siteOrigin(): string {
  const configured = process.env.SITE_ORIGIN?.trim();
  if (!configured) return PRODUCTION_ORIGIN;

  let url: URL;
  try {
    url = new URL(configured);
  } catch {
    return PRODUCTION_ORIGIN;
  }

  if (url.protocol !== 'https:' || !isAllowedHost(url.hostname)) {
    return PRODUCTION_ORIGIN;
  }
  // `.origin` and not the raw string: it drops a trailing slash, a path, and a
  // default port, any of which would turn into a doubled separator downstream.
  return url.origin;
}

/**
 * True only on the canonical production deployment.
 *
 * Staging and previews are the same build serving the same content, so this is
 * what keeps them out of the index — see `src/app/robots.ts`.
 */
export function isProductionOrigin(): boolean {
  return siteOrigin() === PRODUCTION_ORIGIN;
}
