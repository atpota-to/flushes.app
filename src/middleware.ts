import { NextResponse, type NextRequest } from 'next/server';
import { ENTRANCE_SNAPSHOT } from '@/lib/entrance-snapshot';
import { ENTRANCE_BYPASS_COOKIE, ENTRANCE_CLOSED_PATH, ENTRANCE_ENABLED } from '@/lib/entrance';

/**
 * The gate.
 *
 * While `im.flushing.entrance.closed` is set, every page request is rewritten
 * to /closed, so the feed's markup is never sent to anybody. That is the
 * difference between this and the door the component draws: the component is a
 * lid over a page that already exists and can be lifted with devtools, and
 * this is the page not existing.
 *
 * It is not a security boundary and does not pretend to be one. The data
 * behind Flushes is public records on a public firehose, reachable without
 * this site at all — closing the door stops ordinary visitors reading the
 * site, which is what closing a door is for. Somebody who wants the records
 * can have them, and could before.
 *
 * Everything here fails OPEN. A timeout, a bad payload, an unreachable route:
 * all of them leave the site running. The failure that shuts a working site
 * because a fetch went wrong is far worse than the one that leaves it up for
 * another thirty seconds.
 */

/**
 * What is never gated, and why each one.
 *
 *   _next/static, _next/image   the bundle and images the closed page needs
 *   api/                        /api/entrance is what this asks; gating it
 *                               would be a loop, and the rest are public
 *                               reads that were never behind the door
 *   closed                      the destination; rewriting it to itself loops
 *   admin, login, auth/         the way back in for whoever closed it
 *   file extensions             icons, the manifest, robots, the service worker
 */
export const config = {
  matcher: [
    '/((?!_next/static|_next/image|api/|closed|admin|login|auth/|.*\\.[a-zA-Z0-9]+$).*)',
  ],
};

/**
 * The last answer, and when it was given.
 *
 * Module scope, so it survives between requests on the same instance. Thirty
 * seconds is short enough that putting the tape up feels immediate and long
 * enough that a busy minute is one lookup rather than thousands — and the
 * route it asks is edge-cached for sixty, so most of those lookups never leave
 * the CDN.
 *
 * Seeded from the build snapshot: a cold instance answers from the deploy
 * rather than blocking on a network read it may not need.
 */
let cached = { closed: ENTRANCE_SNAPSHOT.config.closed, at: 0 };
const TTL_MS = 30_000;
const TIMEOUT_MS = 2500;

async function isClosed(origin: string): Promise<boolean> {
  const now = Date.now();
  if (now - cached.at < TTL_MS) return cached.closed;

  /* Stamped before the fetch, not after. If the read is slow, every request
     behind it should use the previous answer rather than pile up its own
     lookup — one instance, one request in flight. */
  cached = { ...cached, at: now };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await fetch(`${origin}/api/entrance`, {
      signal: controller.signal,
      headers: { accept: 'application/json' },
    });
    if (response.ok) {
      const body: unknown = await response.json();
      const entrance =
        typeof body === 'object' && body !== null
          ? (body as { config?: { closed?: unknown } }).config
          : null;
      if (entrance) cached = { closed: entrance.closed === true, at: now };
    }
  } catch {
    /* Keep whatever was last known. Deliberately not "assume open": a gate
       that drops the moment its own API hiccups is not a gate. */
  } finally {
    clearTimeout(timer);
  }
  return cached.closed;
}

export async function middleware(request: NextRequest) {
  /* The entrance is switched off, so the gate behind it is too — a site that
     nobody can be shown the door to cannot be shut with one either. First,
     before the cookie and long before the fetch, so that while this is false
     the middleware costs one comparison and never touches the network.

     A published `closed: true` is therefore inert until the switch goes back
     on. That is the right way round: the setting says what should happen when
     the feature ships, and the switch says whether it has. */
  if (!ENTRANCE_ENABLED) return NextResponse.next();

  // The doorkey, set from /admin. Checked before anything is fetched, so the
  // person who closed the site never waits on the lookup that would turn them
  // away.
  if (request.cookies.get(ENTRANCE_BYPASS_COOKIE)?.value === '1') {
    return NextResponse.next();
  }

  if (!(await isClosed(request.nextUrl.origin))) return NextResponse.next();

  const url = request.nextUrl.clone();
  url.pathname = ENTRANCE_CLOSED_PATH;
  url.search = '';
  // A rewrite rather than a redirect: the address bar keeps the URL somebody
  // was sent, so the link still works the moment the door opens again.
  return NextResponse.rewrite(url);
}
