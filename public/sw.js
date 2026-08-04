/* eslint-disable */
/**
 * Flushes service worker.
 *
 * Deliberately hand-written and small. The usual answer here is next-pwa or a
 * Workbox build step, which generates a precache manifest of every build asset;
 * that buys offline-first for a shell this app does not have — every page here
 * is a client component that fetches its own data on mount, so a precached
 * shell offline is a spinner that never resolves. What is actually worth
 * having is the other three things a service worker gives you:
 *
 *   1. Installability. Chrome will not offer to install a site without a
 *      service worker that handles fetch.
 *   2. A second visit that paints from disk instead of the network.
 *   3. Something other than the browser's error page when the connection drops.
 *
 * Three rules keep it from being able to break the app:
 *
 *   - Same-origin GET only. The AT Protocol calls, the OAuth handshake with
 *      whatever PDS the user is on, and Typekit are all cross-origin and are
 *      never seen by this file.
 *   - Anything whose freshness matters is on the bypass list below, and
 *      bypassing means not calling respondWith at all — the request goes to the
 *      network exactly as if no service worker were installed.
 *   - Nothing is cached that is not a 200 from this origin.
 *
 * If this ever does need to be pulled in an emergency, a page can post
 * `flushes:unregister` to it (see the handler at the bottom); the registration
 * and every cache it owns go away and open tabs reload without it.
 */

/* Bump on any change to this file. Cache names are keyed off it, so the old
   ones are dropped on activate rather than lingering under a name that is
   still in use. */
const VERSION = 'v1';

const SHELL = `flushes-shell-${VERSION}`;
const PAGES = `flushes-pages-${VERSION}`;
const ASSETS = `flushes-assets-${VERSION}`;
const OWNED = [SHELL, PAGES, ASSETS];

/* Plain HTML with its CSS inline, not a Next route. A prerendered route would
   link out to a hashed stylesheet, and the one moment this page exists to
   handle is the moment that stylesheet cannot be fetched. */
const OFFLINE_URL = '/offline.html';

const PRECACHE = [OFFLINE_URL, '/icons/icon-192.png'];

/* Caps, so a long session cannot grow the caches without bound. Entries are
   evicted oldest-first; Cache.keys() resolves in insertion order. */
const PAGE_LIMIT = 30;
const ASSET_LIMIT = 160;

/**
 * Requests this worker must never touch.
 *
 *   /api             the feed, the stats, the fundraiser total — all live data
 *   /auth            the OAuth callback, where a cached response would replay a
 *                    used authorization code
 *   /oauth-client-metadata.json
 *                    read by the user's authorization server, which must see
 *                    what this origin says today
 *   /admin           one account's write surface
 *   /_vercel         analytics beacons
 *   ?_rsc= / RSC:1   App Router flight payloads. They are versioned against the
 *                    build that requested them, so a cached one handed to a
 *                    later build is a hydration error rather than a stale page.
 */
function bypass(url, request) {
  const path = url.pathname;
  return (
    path.startsWith('/api/') ||
    path.startsWith('/auth/') ||
    path.startsWith('/admin') ||
    path.startsWith('/_vercel/') ||
    path === '/oauth-client-metadata.json' ||
    url.searchParams.has('_rsc') ||
    request.headers.get('RSC') === '1'
  );
}

/** Build output and static art: content-addressed or effectively immutable. */
function isAsset(url) {
  return (
    url.pathname.startsWith('/_next/static/') ||
    url.pathname.startsWith('/icons/') ||
    /\.(?:png|jpg|jpeg|webp|avif|gif|svg|ico|woff2?)$/i.test(url.pathname)
  );
}

/** Only ever store a real, complete, same-origin 200. */
function storable(response) {
  return Boolean(response) && response.status === 200 && response.type === 'basic';
}

async function put(cacheName, request, response, limit) {
  const cache = await caches.open(cacheName);
  await cache.put(request, response);

  const keys = await cache.keys();
  if (keys.length > limit) {
    await Promise.all(keys.slice(0, keys.length - limit).map((key) => cache.delete(key)));
  }
}

/**
 * Navigations: network first.
 *
 * Never cache-first. The feed is the point of the site and a cached shell that
 * paints instantly with yesterday's markup is worse than waiting. The cache is
 * only consulted when the network has actually failed.
 */
async function navigation(event) {
  try {
    const fresh = await fetch(event.request);
    if (storable(fresh)) {
      const copy = fresh.clone();
      event.waitUntil(put(PAGES, event.request, copy, PAGE_LIMIT));
    }
    return fresh;
  } catch {
    // ignoreSearch, so /flush/handle/rkey answers for the same page arrived at
    // with a tracking parameter on the end.
    const cached = await caches.match(event.request, { ignoreSearch: true });
    if (cached) return cached;

    const offline = await caches.match(OFFLINE_URL);
    return offline || Response.error();
  }
}

/**
 * Assets: cache first.
 *
 * Safe because the URLs carry a build hash or name a file that is replaced
 * rather than edited, so a hit is by construction the right bytes — there is no
 * version of /_next/static/chunks/abc123.js other than this one.
 */
async function asset(request) {
  const cached = await caches.match(request);
  if (cached) return cached;

  try {
    const fresh = await fetch(request);
    if (storable(fresh)) {
      const copy = fresh.clone();
      put(ASSETS, request, copy, ASSET_LIMIT);
    }
    return fresh;
  } catch {
    return Response.error();
  }
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(SHELL);
      // Individually, not addAll: addAll is atomic, so one 404 during a deploy
      // would fail the whole install and leave the worker never activating.
      await Promise.all(
        PRECACHE.map((url) => cache.add(new Request(url, { cache: 'reload' })).catch(() => {})),
      );
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const names = await caches.keys();
      await Promise.all(
        names
          .filter((name) => name.startsWith('flushes-') && !OWNED.includes(name))
          .map((name) => caches.delete(name)),
      );
      await self.clients.claim();
    })(),
  );
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (bypass(url, request)) return;

  if (request.mode === 'navigate') {
    event.respondWith(navigation(event));
    return;
  }

  if (isAsset(url)) {
    event.respondWith(asset(request));
  }
});

/** The escape hatch. See the header. */
self.addEventListener('message', (event) => {
  if (event.data !== 'flushes:unregister') return;

  event.waitUntil(
    (async () => {
      const names = await caches.keys();
      await Promise.all(
        names.filter((name) => name.startsWith('flushes-')).map((name) => caches.delete(name)),
      );
      await self.registration.unregister();

      const windows = await self.clients.matchAll({ type: 'window' });
      windows.forEach((client) => client.navigate(client.url));
    })(),
  );
});
