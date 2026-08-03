/**
 * Server-side atproto identity and repository reads.
 *
 * Everything the server is allowed to fetch on a caller's behalf goes through
 * here. That is deliberate: C3 in AUDIT.md was an unauthenticated SSRF, where
 * `api/bluesky/profile` took a `pdsEndpoint` string from the request body,
 * interpolated it into a fetch URL and relayed the response. The fix was that
 * no route accepts a URL, a hostname or an endpoint from the caller — a server
 * endpoint is only ever *derived* from a DID document, and only after it has
 * been checked against the rules in `isSafeHttpsUrl` below.
 *
 * The DID -> handle half of this module is lifted verbatim (comments included)
 * out of `src/app/api/bluesky/profile/route.ts`, which is now a thin wrapper
 * over `resolveDidToHandle`. It was the reference implementation for "resolve
 * an identity without trusting what the identity claims about itself", and the
 * three new interaction routes need exactly the same thing, so it lives in one
 * place now rather than being copied a fourth time.
 *
 * Only three hosts are reachable from this file: plc.directory, the public
 * AppView, and a PDS whose address came out of a DID document.
 */

const PLC_DIRECTORY = 'https://plc.directory';
const APPVIEW = 'https://public.api.bsky.app';

/** Identifies us to plc.directory and to strangers' PDSes. */
const USER_AGENT = 'flushes.app';

/** DID -> PDS endpoint. Cheap to recompute, but every hydrated record needs it. */
const PDS_CACHE_TTL_MS = 10 * 60 * 1000;
const PDS_CACHE_MAX_ENTRIES = 1000;

/** DID -> verified handle. Same reasoning; a busy thread repeats a handful of DIDs. */
const HANDLE_CACHE_TTL_MS = 10 * 60 * 1000;
const HANDLE_CACHE_MAX_ENTRIES = 1000;

/* -------------------------------------------------------------------------- */
/* Address safety                                                             */
/* -------------------------------------------------------------------------- */

/**
 * A dotted-quad, tested against a hostname the WHATWG URL parser has already
 * normalised. That ordering matters: `new URL('https://127.1')` yields the
 * hostname `127.0.0.1`, and so do the octal and integer spellings
 * (`0177.0.0.1`, `2130706433`). Regexing the raw string instead would miss all
 * three.
 */
const IPV4_LITERAL = /^\d{1,3}(?:\.\d{1,3}){3}$/;

/**
 * Hostnames this server will not contact, whatever a DID document says.
 *
 * A DID document is written by whoever controls the DID, so `serviceEndpoint`
 * is attacker-controlled data in exactly the way the old `pdsEndpoint` request
 * field was — the only difference is one more hop. Anyone can mint a did:web
 * or a did:plc pointing at `http://169.254.169.254` (cloud metadata),
 * `https://10.0.0.5` (whatever else is in the VPC) or `https://localhost:3000`
 * (this process) and then ask us to hydrate a record from it.
 */
function isSafePublicHostname(hostname: string): boolean {
  const host = hostname.toLowerCase();

  if (!host) return false;
  if (host === 'localhost' || host.endsWith('.localhost')) return false;
  if (host === 'local' || host.endsWith('.local')) return false;
  if (host === 'internal' || host.endsWith('.internal')) return false;
  if (IPV4_LITERAL.test(host)) return false;
  // The URL parser wraps every IPv6 literal in brackets, so `[::1]`, `[::]`
  // and `[fd00::1]` are all caught here without parsing the address itself.
  if (host.startsWith('[') || host.includes(':')) return false;

  return true;
}

/**
 * The full test an address must pass before this server sends it a request.
 *
 * Plain-text http is out because a PDS response is used to render someone's
 * identity, and credentials in the authority (`https://user:pass@host/`) are
 * out because they are only ever an attempt to confuse a URL parser — no real
 * atproto service endpoint carries them.
 *
 * Note that ports are *not* restricted: self-hosted PDSes on a non-443 port
 * are legitimate, and the hostname rules above already exclude the addresses
 * where a surprising port would be interesting to an attacker.
 */
function isSafeHttpsUrl(value: string): boolean {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }

  if (url.protocol !== 'https:') return false;
  if (url.username !== '' || url.password !== '') return false;

  return isSafePublicHostname(url.hostname);
}

/* -------------------------------------------------------------------------- */
/* Fetch plumbing                                                             */
/* -------------------------------------------------------------------------- */

/**
 * Narrow an unknown JSON value to something with properties.
 *
 * Exported because every consumer of `PdsRecord.value` has to do this before
 * it can look at a single field, and a private copy per route is how five
 * slightly different notions of "is this an object" end up in one codebase.
 */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/**
 * Fetch JSON, or null on anything that isn't a 2xx with a JSON body.
 *
 * `cache: 'no-store'` is explicit because Next's patched fetch defaults to
 * caching in the App Router, and a silently cached DID document would pin a
 * user's PDS to a stale host for the lifetime of the deployment. Freshness for
 * *callers* is handled by the route-level `Cache-Control` headers instead,
 * where it is visible.
 *
 * Returns `unknown` rather than `any`: every caller below narrows the shape it
 * needs, because all of this is third-party data.
 */
async function fetchJson(url: string, signal: AbortSignal): Promise<unknown> {
  try {
    const res = await fetch(url, {
      signal,
      cache: 'no-store',
      headers: { accept: 'application/json', 'user-agent': USER_AGENT },
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

/**
 * A tiny TTL map with a hard size cap, so a burst of unique DIDs cannot grow
 * the cache without bound in a long-lived serverless instance.
 *
 * `get` returns `undefined` for a miss. Callers store `string | null`, so a
 * cached negative ("this DID has no usable PDS") is distinguishable from a
 * miss and is not re-fetched on every record in a thread.
 */
function createTtlCache<V>(ttlMs: number, maxEntries: number) {
  const store = new Map<string, { at: number; value: V }>();

  return {
    get(key: string): V | undefined {
      const hit = store.get(key);
      if (!hit) return undefined;
      if (Date.now() - hit.at > ttlMs) {
        store.delete(key);
        return undefined;
      }
      return hit.value;
    },
    set(key: string, value: V): void {
      // A Map iterates in insertion order, so the first key is the oldest
      // write — good enough eviction for a cache whose entries all expire
      // anyway.
      if (!store.has(key) && store.size >= maxEntries) {
        const oldest = store.keys().next();
        if (!oldest.done) store.delete(oldest.value);
      }
      store.set(key, { at: Date.now(), value });
    },
  };
}

const pdsCache = createTtlCache<string | null>(PDS_CACHE_TTL_MS, PDS_CACHE_MAX_ENTRIES);
const handleCache = createTtlCache<string | null>(HANDLE_CACHE_TTL_MS, HANDLE_CACHE_MAX_ENTRIES);

/* -------------------------------------------------------------------------- */
/* DID documents                                                              */
/* -------------------------------------------------------------------------- */

/** at://alice.example.com -> alice.example.com */
function handleFromAka(alsoKnownAs: unknown): string | null {
  if (!Array.isArray(alsoKnownAs)) return null;
  for (const aka of alsoKnownAs) {
    if (typeof aka === 'string' && aka.startsWith('at://')) {
      const handle = aka.slice('at://'.length).trim();
      if (handle) return handle;
    }
  }
  return null;
}

/**
 * Resolve a did:web to its document URL.
 *
 * Only the plain `did:web:example.com` form is supported; the path form
 * (`did:web:example.com:user:alice`) is rare in atproto and would need
 * percent-decoding rules we don't otherwise need. Returning null just means
 * the caller falls back to showing the DID.
 *
 * The hostname is run through the same address rules as a resolved PDS. The
 * version of this function that lived in the profile route only rejected
 * `localhost` by prefix, which let `did:web:192.168.1.1` and
 * `did:web:metadata.internal` through — the DID is caller-supplied, so that
 * was the SSRF primitive again with a `did:web:` in front of it.
 */
function didWebDocUrl(did: string): string | null {
  const rest = did.slice('did:web:'.length);
  if (!rest || rest.includes(':')) return null;

  let host: string;
  try {
    host = decodeURIComponent(rest);
  } catch {
    // A lone '%' makes decodeURIComponent throw; unresolvable, not a 500.
    return null;
  }

  // Reject anything that isn't a plain public hostname.
  if (!/^[a-z0-9.-]+$/i.test(host)) return null;

  const url = `https://${host}/.well-known/did.json`;
  return isSafeHttpsUrl(url) ? url : null;
}

/** Fetch a DID document (the W3C shape, with `service` as an array). */
async function fetchDidDocument(did: string, signal: AbortSignal): Promise<unknown> {
  if (did.startsWith('did:plc:')) {
    // The document, not `/data`. plc.directory serves both: `/data` is PLC's
    // own operation state, where services are an object keyed by name with an
    // `endpoint` field, while the bare path serves the standard DID document
    // every other atproto implementation reads. Only one of those shapes is
    // worth teaching this app.
    return fetchJson(`${PLC_DIRECTORY}/${encodeURIComponent(did)}`, signal);
  }
  if (did.startsWith('did:web:')) {
    const url = didWebDocUrl(did);
    return url ? fetchJson(url, signal) : null;
  }
  return null;
}

/** Read the claimed handle out of the DID document. */
async function claimedHandle(did: string, signal: AbortSignal): Promise<string | null> {
  if (did.startsWith('did:plc:')) {
    const doc = await fetchJson(`${PLC_DIRECTORY}/${encodeURIComponent(did)}/data`, signal);
    return isRecord(doc) ? handleFromAka(doc.alsoKnownAs) : null;
  }
  if (did.startsWith('did:web:')) {
    const url = didWebDocUrl(did);
    if (!url) return null;
    const doc = await fetchJson(url, signal);
    return isRecord(doc) ? handleFromAka(doc.alsoKnownAs) : null;
  }
  return null;
}

/**
 * A DID document's `alsoKnownAs` is written by whoever controls the DID, so on
 * its own it is a claim, not proof — exactly the mistake the firehose worker
 * was making by trusting a handle out of a record body. A handle is only real
 * if resolving it independently points back at the same DID, so verify that
 * before we render it as someone's identity.
 */
async function handleResolvesTo(
  handle: string,
  did: string,
  signal: AbortSignal,
): Promise<boolean> {
  const resolved = await resolveHandleToDid(handle, signal);
  return resolved !== null && resolved === did;
}

/* -------------------------------------------------------------------------- */
/* Public API                                                                 */
/* -------------------------------------------------------------------------- */

/**
 * handle -> DID, via the public AppView.
 *
 * The AppView is trusted for this direction only: it is the thing that owns
 * the handle namespace, and the answer is checked against the DID we started
 * from wherever it matters.
 */
export async function resolveHandleToDid(
  handle: string,
  signal: AbortSignal,
): Promise<string | null> {
  const data = await fetchJson(
    `${APPVIEW}/xrpc/com.atproto.identity.resolveHandle?handle=${encodeURIComponent(handle)}`,
    signal,
  );
  if (!isRecord(data) || typeof data.did !== 'string') return null;
  return data.did;
}

/**
 * DID -> handle, bidirectionally verified: read the claim out of the DID
 * document, then confirm the handle resolves back to this DID. Returns null
 * when either half fails, which callers render as the bare DID.
 */
export async function resolveDidToHandle(
  did: string,
  signal: AbortSignal,
): Promise<string | null> {
  const handle = await claimedHandle(did, signal);
  if (!handle) return null;
  return (await handleResolvesTo(handle, did, signal)) ? handle : null;
}

/**
 * `resolveDidToHandle` memoised for ten minutes, negatives included.
 *
 * Hydrating a thread means resolving the same few authors over and over, at
 * two outbound requests each. The uncached function stays exported because
 * `api/bluesky/profile` is a one-shot lookup where a fresh answer is worth
 * more than a saved round trip — a user who just changed their handle expects
 * the nav bar to notice.
 */
export async function resolveDidToHandleCached(
  did: string,
  signal: AbortSignal,
): Promise<string | null> {
  const cached = handleCache.get(did);
  if (cached !== undefined) return cached;

  const handle = await resolveDidToHandle(did, signal);
  handleCache.set(did, handle);
  return handle;
}

/**
 * DID -> the https origin of that repo's personal data server, or null if
 * there isn't one we are willing to talk to.
 *
 * The endpoint comes from the `#atproto_pds` service entry of the DID
 * document and is then held to `isSafeHttpsUrl`. Both halves matter: the
 * service id/type pair stops us picking up some unrelated service the DID
 * also advertises, and the address check stops the DID's owner from pointing
 * us at something inside our own network.
 */
export async function resolvePdsEndpoint(
  did: string,
  signal: AbortSignal,
): Promise<string | null> {
  const cached = pdsCache.get(did);
  if (cached !== undefined) return cached;

  const doc = await fetchDidDocument(did, signal);
  const endpoint = pdsFromDidDocument(doc);
  const safe = endpoint !== null && isSafeHttpsUrl(endpoint) ? endpoint : null;

  pdsCache.set(did, safe);
  return safe;
}

function pdsFromDidDocument(doc: unknown): string | null {
  if (!isRecord(doc) || !Array.isArray(doc.service)) return null;

  const services: unknown[] = doc.service;
  for (const entry of services) {
    if (!isRecord(entry)) continue;
    // `id` is a fragment relative to the document (`#atproto_pds`) in
    // practice, but the spec permits the absolute form
    // (`did:plc:xyz#atproto_pds`), so match on the suffix.
    if (typeof entry.id !== 'string' || !entry.id.endsWith('#atproto_pds')) continue;
    if (entry.type !== 'AtprotoPersonalDataServer') continue;
    if (typeof entry.serviceEndpoint !== 'string') continue;
    return entry.serviceEndpoint;
  }
  return null;
}

/** What `com.atproto.repo.getRecord` returns, with the body left unopened. */
export interface PdsRecord {
  uri: string;
  cid: string;
  /**
   * The record body, exactly as its author's repo stores it. Nothing enforces
   * the lexicon on the way out of a PDS, so this is `unknown` on purpose:
   * narrow it at the point of use and drop whatever doesn't fit.
   */
  value: unknown;
}

/**
 * Read one record out of someone's repo, unauthenticated.
 *
 * Repo records are world-readable, so no token is involved and none is ever
 * forwarded — the SSRF that was fixed here worked precisely because the old
 * handler relayed the caller's credentials to a host the caller picked.
 * Returns null for a missing record, an unreachable PDS, a DID with no usable
 * service entry, or a body that isn't shaped like a getRecord response.
 */
export async function getRecord(
  did: string,
  collection: string,
  rkey: string,
  signal: AbortSignal,
): Promise<PdsRecord | null> {
  const endpoint = await resolvePdsEndpoint(did, signal);
  if (!endpoint) return null;

  // Build the URL through the parser rather than string concatenation. A
  // service endpoint carrying a fragment or a query string would otherwise
  // swallow the path we append to it.
  const url = new URL(endpoint);
  url.hash = '';
  url.search = '';
  url.pathname = `${url.pathname.replace(/\/+$/, '')}/xrpc/com.atproto.repo.getRecord`;
  url.searchParams.set('repo', did);
  url.searchParams.set('collection', collection);
  url.searchParams.set('rkey', rkey);

  const body = await fetchJson(url.toString(), signal);
  if (!isRecord(body)) return null;
  if (typeof body.uri !== 'string' || typeof body.cid !== 'string') return null;
  if (body.value === undefined) return null;

  return { uri: body.uri, cid: body.cid, value: body.value };
}

/**
 * Run `worker` over `items` with at most `limit` in flight, dropping the ones
 * that return null or throw.
 *
 * Hydrating a flush's interactions means one PDS round trip per author, so it
 * is the only expensive thing the read routes do and it is the only place they
 * can fall over. The discipline is the same in both of them: bounded fan-out
 * so we don't open a hundred sockets at a stranger's server, and per-item
 * failure so one dead PDS costs one reaction rather than the whole response.
 *
 * Results keep the order of `items`; callers re-sort as they need to. This
 * lives in `pds.ts` because both interaction routes need it and hydration is
 * the only thing it is used for.
 */
export async function mapWithConcurrency<In, Out>(
  items: readonly In[],
  limit: number,
  worker: (item: In, index: number) => Promise<Out | null>,
): Promise<Out[]> {
  const results: (Out | null)[] = new Array<Out | null>(items.length).fill(null);
  let next = 0;

  const runners = Array.from({ length: Math.min(Math.max(limit, 1), items.length) }, async () => {
    for (;;) {
      const index = next++;
      if (index >= items.length) return;
      try {
        results[index] = await worker(items[index], index);
      } catch {
        // Deliberately swallowed: a worker that throws is one skipped record.
        results[index] = null;
      }
    }
  });

  await Promise.all(runners);
  return results.filter((value): value is Out => value !== null);
}
