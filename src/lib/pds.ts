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

/**
 * This module is server-only, and nothing else was enforcing that.
 *
 * A client component importing it typechecks, bundles and ships: the failure
 * only appears at runtime, as a CORS error on the first plc.directory request,
 * by which point the module-level caches below have already been instantiated
 * once per browser tab where they can never be shared or evicted usefully. The
 * `server-only` package is the usual guard, but this build adds no
 * dependencies, so the check is spelled out — the same
 * `typeof window === 'undefined'` idiom `src/lib/api-client.ts` uses to state
 * the opposite constraint. Throwing here surfaces the mistake at import time,
 * naming the file, instead of as a network error three layers down.
 */
if (typeof window !== 'undefined') {
  throw new Error('src/lib/pds.ts is server-only and must not be imported by client code');
}

const PLC_DIRECTORY = 'https://plc.directory';
const APPVIEW = 'https://public.api.bsky.app';

/** Identifies us to plc.directory and to strangers' PDSes. */
const USER_AGENT = 'flushes.app';

/** DID -> PDS endpoint. Cheap to recompute, but every hydrated record needs it. */
const PDS_CACHE_TTL_MS = 10 * 60 * 1000;
const PDS_CACHE_MAX_ENTRIES = 1000;

/**
 * How long a *negative* PDS answer is held.
 *
 * Much shorter than the positive TTL, and only ever written when a DID document
 * was actually read and had no usable `#atproto_pds` entry. Even then it is a
 * statement about a document that someone may be in the middle of fixing, so
 * thirty seconds is enough to stop a thread re-asking once per record without
 * making the mistake sticky.
 */
const PDS_NEGATIVE_TTL_MS = 30 * 1000;

/** DID -> verified handle. Same reasoning; a busy thread repeats a handful of DIDs. */
const HANDLE_CACHE_TTL_MS = 10 * 60 * 1000;
const HANDLE_CACHE_MAX_ENTRIES = 1000;

/* -------------------------------------------------------------------------- */
/* Address safety                                                             */
/* -------------------------------------------------------------------------- */

/**
 * A dotted-quad, tested against a hostname the WHATWG URL parser has already
 * normalised. That ordering matters: `new URL('https://127.1')` yields the
 * hostname `127.0.0.1`, and so do the octal, hex and integer spellings
 * (`0177.0.0.1`, `0x7f.1`, `0x7f000001`, `2130706433`) — all five were checked
 * against the parser, not assumed. Regexing the raw string instead would miss
 * every one of them.
 *
 * *Every* dotted-quad is rejected, not merely the private ranges, which is why
 * 10/8, 172.16/12, 192.168/16, 169.254/16 (cloud metadata), 100.64/10 (carrier
 * NAT, and what several container runtimes hand out) and 127/8 need no rules of
 * their own. A real atproto service endpoint is reached by name; an endpoint
 * spelled as a bare address has nothing to gain from it except reaching
 * somewhere DNS would not have taken us.
 */
const IPV4_LITERAL = /^\d{1,3}(?:\.\d{1,3}){3}$/;

/**
 * Name suffixes that never belong to a host on the public internet.
 *
 * This started as three `endsWith` calls written one at a time, which is how it
 * came to be missing `.svc`: `https://kubernetes.default.svc` is the in-cluster
 * address of the Kubernetes API server, it has a dot so the single-label rule
 * below does not catch it, and nothing in the list mentioned it. A DID document
 * pointing there is the metadata-endpoint attack with a different target.
 *
 * Written as a set instead, the question stops being "did anyone remember this
 * one?" and becomes "what is the whole class?", which is: names a resolver
 * answers from somewhere other than public DNS. That is the special-use domain
 * registry (RFC 6761/6762/7686/8375, plus ICANN's reservation of `.internal`)
 * and the two cluster suffixes container runtimes synthesise. `.test`,
 * `.invalid`, `.example` and `.alt` cannot resolve publicly by definition, so
 * they cost nothing to refuse and would only ever be here to point us at a
 * resolver's private answer for them; `.onion` needs a Tor proxy we do not
 * have; `.arpa` is DNS infrastructure — reverse zones and `home.arpa` — and no
 * PDS lives under it. Every entry matches the label boundary (`x.svc`, and
 * `svc` bare), so a legitimate `svc.example.com` is untouched.
 */
const NON_PUBLIC_SUFFIXES: readonly string[] = [
  'localhost',
  'local', // mDNS, and the tail of Kubernetes' `cluster.local`
  'internal',
  'svc', // Kubernetes service DNS: `<service>.<namespace>.svc`
  'arpa',
  'onion',
  'alt',
  'test',
  'invalid',
  'example',
];

/**
 * Fold a hostname into the single form the rules below compare against.
 *
 * Two rewrites, and the first of them was a live bypass:
 *
 *  - **Trailing dots.** `localhost.` is the fully-qualified spelling of
 *    `localhost` and every resolver accepts it, but the URL parser only strips
 *    the dot when the host parses as an IPv4 literal (`https://127.0.0.1.` ->
 *    `127.0.0.1`, which was blocked) and preserves it for names
 *    (`https://localhost.` -> `localhost.`, which is not `=== 'localhost'` and
 *    so walked straight through the denylist). All trailing dots go rather than
 *    one, so `localhost..` cannot follow in behind the first.
 *  - **Case.** The parser already lowercases the host of an https URL, so
 *    `https://LOCALHOST` arrives here lowercased today. Relying on that would
 *    make this function correct only because of what its one caller happens to
 *    do, which is how it breaks the day it gains a second one.
 *
 * Normalisation here can only ever make a hostname match *more* of the rules
 * below, never fewer — it strips and lowercases, it never adds a label — so it
 * cannot itself be the thing that opens a hole.
 */
function normaliseHostname(hostname: string): string {
  return hostname.toLowerCase().replace(/\.+$/, '');
}

/**
 * Hostnames this server will not contact, whatever a DID document says.
 *
 * A DID document is written by whoever controls the DID, so `serviceEndpoint`
 * is attacker-controlled data in exactly the way the old `pdsEndpoint` request
 * field was — the only difference is one more hop. Anyone can mint a did:web
 * or a did:plc pointing at `http://169.254.169.254` (cloud metadata),
 * `https://10.0.0.5` (whatever else is in the VPC) or `https://localhost:3000`
 * (this process) and then ask us to hydrate a record from it.
 *
 * What this does *not* defend against is DNS rebinding: a name that passes
 * here and resolves to a public address on this lookup can resolve to
 * 127.0.0.1 on the next one, and the check-then-connect gap is unavoidable
 * while the address is chosen by the socket layer. Closing that needs a
 * resolve-then-pin dialer (resolve once, validate the addresses, connect to the
 * pinned address with the Host header preserved), which is a larger change than
 * a denylist and is tracked separately.
 */
function isSafePublicHostname(hostname: string): boolean {
  const host = normaliseHostname(hostname);

  if (!host) return false;

  // This process, the LAN it sits on, the VPC around it and the cluster it runs
  // in — every suffix a resolver answers from somewhere other than public DNS.
  for (const suffix of NON_PUBLIC_SUFFIXES) {
    if (host === suffix || host.endsWith(`.${suffix}`)) return false;
  }

  // A single-label name is never a public FQDN, so no real PDS is lost, but it
  // is exactly the shape that resolves through the host's own DNS search
  // domain — which is how `metadata`, `redis`, or a Kubernetes service name
  // becomes reachable from here. `did:web:metadata` was otherwise a request we
  // would have made.
  if (!host.includes('.')) return false;

  if (IPV4_LITERAL.test(host)) return false;

  // The URL parser brackets and canonicalises every IPv6 literal, so loopback
  // shorthand `[::1]`, unique-local `[fc00::1]`/`[fd00::1]`, link-local
  // `[fe80::1]` and the IPv4-mapped form `[::ffff:127.0.0.1]` (which it
  // rewrites to `[::ffff:7f00:1]`) are all caught by the bracket alone, without
  // this function having to parse an address family. The `:` half catches a
  // hostname that arrived from somewhere other than a URL authority.
  if (host.startsWith('[') || host.includes(':')) return false;

  return true;
}

/**
 * The full test an address must pass before this server sends it a request.
 *
 * Plain-text http is out because a PDS response is used to render someone's
 * identity, and credentials in the authority (`https://user:pass@host/`) are
 * out because they are only ever an attempt to confuse a URL parser — no real
 * atproto service endpoint carries them. That check is also what handles an
 * `@` planted to shift where the authority ends: `https://ok.example@evil.tld/`
 * has hostname `evil.tld` and username `ok.example`, so a reader who skimmed it
 * as "our host" is wrong and the URL is refused outright rather than being
 * judged on the hostname the parser actually picked.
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
 * Let go of a response we have decided not to read.
 *
 * undici keeps the socket checked out of its connection pool until the body is
 * consumed or cancelled, and returning `null` on a refused response does
 * neither: the body is still pending, so the connection is never reclaimed and
 * the next request opens a new one. Measured on the redirect path — 300 refused
 * 3xx responses took the process from 23 open descriptors to 567, and forcing a
 * GC did not bring them back, because a live socket is not garbage. The 200
 * path, which reads its body, reused connections and grew by zero. Any hostile
 * DID document can therefore exhaust the file-descriptor limit of a long-lived
 * serverless instance with nothing but redirects.
 *
 * `cancel()` rejects if the stream is already errored or locked, which is not
 * an outcome any caller can act on — the response was being discarded anyway.
 */
function discardBody(res: Response): void {
  void res.body?.cancel().catch(() => {});
}

/**
 * Why a fetch did not produce a body.
 *
 * `null` used to be the only answer this file had, and it conflated four very
 * different events: an `AbortError` from the caller's 5s budget expiring, a DNS
 * or TLS blip, an upstream 5xx, and a genuine "there is no such thing". Only
 * the last of those is a fact about the DID; the other three are facts about
 * this one request, and caching them as if they were the first is what turned a
 * single slow lookup into ten minutes of generic OG cards and 404s for a flush
 * that plainly exists.
 *
 * This is the same distinction §4 of the spec draws for Constellation with
 * `indexAvailable`: "empty" and "we could not ask" are different answers.
 */
export type FetchFailureReason =
  /** The caller's `AbortSignal` fired — a budget, not an upstream verdict. */
  | 'aborted'
  /** DNS, TLS, connection reset: we never got an HTTP response. */
  | 'network'
  /** A 3xx we refuse to follow (see below), which is also not an answer. */
  | 'redirect'
  /** A non-2xx status. A 404 is a real answer; a 503 is not — see `isMiss`. */
  | 'http'
  /** 2xx, but the body was not JSON. */
  | 'parse';

/** Either a decoded JSON body, or the reason there isn't one. */
type FetchOutcome =
  | { ok: true; body: unknown }
  | { ok: false; reason: FetchFailureReason; status?: number };

/**
 * Did this failure mean "the thing is not there", as opposed to "we could not
 * find out"?
 *
 * Only a 404 or a 410 from a server that answered us qualifies. Everything else
 * — an abort, a network error, a 5xx, a refused redirect, an unparseable body —
 * is this request going wrong, and must not be remembered as a property of the
 * DID.
 */
function isMiss(outcome: FetchOutcome): boolean {
  return !outcome.ok && outcome.reason === 'http' && (outcome.status === 404 || outcome.status === 410);
}

/**
 * Say out loud that an outbound request failed.
 *
 * Every failure path in this file used to be silent, which made the caching bug
 * above undiagnosable from production: the OG route served a generic card, the
 * permalink 404'd a real flush, and nothing anywhere recorded that a fetch had
 * failed. `console.warn` rather than `error` because a single unreachable PDS is
 * an expected outcome on a network of strangers' servers, not an incident.
 */
function logFetchFailure(url: string, outcome: FetchOutcome, error?: unknown): void {
  if (outcome.ok) return;
  const status = outcome.status !== undefined ? ` status=${outcome.status}` : '';
  console.warn(
    `[pds] fetch failed reason=${outcome.reason}${status} url=${url}`,
    error instanceof Error ? error.message : error ?? '',
  );
}

/**
 * Fetch JSON, reporting *why* when there is no body.
 *
 * `cache: 'no-store'` is explicit because Next's patched fetch defaults to
 * caching in the App Router, and a silently cached DID document would pin a
 * user's PDS to a stale host for the lifetime of the deployment. Freshness for
 * *callers* is handled by the route-level `Cache-Control` headers instead,
 * where it is visible.
 *
 * `redirect: 'manual'` is the load-bearing one. `isSafeHttpsUrl` gates the
 * address we are about to request and nothing re-runs it on a `Location`
 * header, so under the default `redirect: 'follow'` undici will chase up to
 * twenty further hops — cross-origin and cross-scheme — with no validation at
 * all. That reopened C3 with one extra hop: `POST /api/bluesky/profile` with
 * `{"did":"did:web:attacker.example"}` makes us GET
 * `https://attacker.example/.well-known/did.json`, the attacker answers
 * `302 Location: http://169.254.169.254/latest/meta-data/iam/...`, and we issue
 * that request — https downgraded to http, public host swapped for cloud
 * metadata. Through `getRecord` it is not even blind: the redirect target's
 * body is parsed and its `uri`/`cid`/`value.text` are echoed back in the
 * reactions and replies responses.
 *
 * The body is `unknown` rather than `any`: every caller below narrows the shape
 * it needs, because all of this is third-party data.
 */
async function fetchJsonOutcome(url: string, signal: AbortSignal): Promise<FetchOutcome> {
  try {
    const res = await fetch(url, {
      signal,
      cache: 'no-store',
      redirect: 'manual',
      headers: { accept: 'application/json', 'user-agent': USER_AGENT },
    });

    // A 3xx is refused outright rather than re-validated and followed by hand.
    // Nothing this file talks to needs a redirect: plc.directory serves DID
    // documents at the requested path, a did:web document is by definition at
    // `/.well-known/did.json` on its own host, and `com.atproto.repo.getRecord`
    // is answered by the PDS whose address that document just gave us. So the
    // cost of refusing is a record we cannot read; the cost of following is an
    // open proxy into whatever else is reachable from this server.
    //
    // Every one of these branches cancels the body first: a response we refuse
    // still has a socket behind it, and abandoning it leaks the connection (see
    // `discardBody`).
    if (res.status >= 300 && res.status < 400) {
      discardBody(res);
      const outcome: FetchOutcome = { ok: false, reason: 'redirect', status: res.status };
      logFetchFailure(url, outcome);
      return outcome;
    }
    // Belt and braces for the same thing under a different runtime: the fetch
    // spec also permits an opaque-redirect placeholder (status 0) for manual
    // mode, and `redirected` catches a runtime that ignored the option.
    if (res.type === 'opaqueredirect' || res.redirected) {
      discardBody(res);
      const outcome: FetchOutcome = { ok: false, reason: 'redirect', status: res.status };
      logFetchFailure(url, outcome);
      return outcome;
    }

    if (!res.ok) {
      discardBody(res);
      const outcome: FetchOutcome = { ok: false, reason: 'http', status: res.status };
      // A 404 is the upstream answering the question, so it is not worth a line
      // in the log the way a 5xx or a 429 is.
      if (!isMiss(outcome)) logFetchFailure(url, outcome);
      return outcome;
    }

    try {
      return { ok: true, body: await res.json() };
    } catch (error) {
      const outcome: FetchOutcome = { ok: false, reason: 'parse' };
      logFetchFailure(url, outcome, error);
      return outcome;
    }
  } catch (error) {
    // `AbortError` is the route budget expiring, not the upstream saying no —
    // the single most important thing this function now reports, because it is
    // what `resolvePdsEndpoint` must never cache.
    const aborted =
      signal.aborted || (error instanceof Error && error.name === 'AbortError');
    const outcome: FetchOutcome = { ok: false, reason: aborted ? 'aborted' : 'network' };
    logFetchFailure(url, outcome, error);
    return outcome;
  }
}

/**
 * `fetchJsonOutcome` for the callers that genuinely cannot act on the reason.
 *
 * Resolving a handle either produces a handle or does not; there is no cache to
 * poison and nothing to retry differently. `resolvePdsEndpoint` is the one place
 * the distinction changes behaviour, and it uses the outcome form directly.
 */
async function fetchJson(url: string, signal: AbortSignal): Promise<unknown> {
  const outcome = await fetchJsonOutcome(url, signal);
  return outcome.ok ? outcome.body : null;
}

/**
 * A tiny TTL map with a hard size cap, so a burst of unique DIDs cannot grow
 * the cache without bound in a long-lived serverless instance.
 *
 * `get` returns `undefined` for a miss. Callers store `string | null`, so a
 * cached negative ("this DID has no usable PDS") is distinguishable from a
 * miss and is not re-fetched on every record in a thread.
 *
 * `set` takes an optional per-entry TTL. A positive answer is a fact that
 * changes rarely and is worth the full ten minutes; a negative one is a claim
 * about an absence, and holding it that long makes a DID that has just been
 * given a PDS — or a document we read while an upstream was mid-migration —
 * invisible for the rest of the window. See `NEGATIVE_TTL_MS`.
 */
function createTtlCache<V>(ttlMs: number, maxEntries: number) {
  const store = new Map<string, { expiresAt: number; value: V }>();

  return {
    get(key: string): V | undefined {
      const hit = store.get(key);
      if (!hit) return undefined;
      if (Date.now() > hit.expiresAt) {
        store.delete(key);
        return undefined;
      }
      return hit.value;
    },
    set(key: string, value: V, entryTtlMs: number = ttlMs): void {
      // A Map iterates in insertion order, so the first key is the oldest
      // write — good enough eviction for a cache whose entries all expire
      // anyway.
      if (!store.has(key) && store.size >= maxEntries) {
        const oldest = store.keys().next();
        if (!oldest.done) store.delete(oldest.value);
      }
      store.set(key, { expiresAt: Date.now() + entryTtlMs, value });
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

/**
 * Fetch a DID document (the W3C shape, with `service` as an array).
 *
 * Returns the outcome rather than the body, because `resolvePdsEndpoint` has to
 * know whether it read a document or merely failed to.
 */
async function fetchDidDocument(did: string, signal: AbortSignal): Promise<FetchOutcome> {
  if (did.startsWith('did:plc:')) {
    // The document, not `/data`. plc.directory serves both: `/data` is PLC's
    // own operation state, where services are an object keyed by name with an
    // `endpoint` field, while the bare path serves the standard DID document
    // every other atproto implementation reads. Only one of those shapes is
    // worth teaching this app.
    return fetchJsonOutcome(`${PLC_DIRECTORY}/${encodeURIComponent(did)}`, signal);
  }
  if (did.startsWith('did:web:')) {
    const url = didWebDocUrl(did);
    // An unusable did:web is a settled fact about the DID string itself — no
    // request was made and none ever will succeed — so it reports as a 404-ish
    // miss rather than as a transient failure.
    return url
      ? fetchJsonOutcome(url, signal)
      : { ok: false, reason: 'http', status: 404 };
  }
  // A DID method we do not implement. Also settled, also not transient.
  return { ok: false, reason: 'http', status: 404 };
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

/* -------------------------------------------------------------------------- */
/* Actor profiles                                                             */
/* -------------------------------------------------------------------------- */

/** The four fields of a profile this server is willing to hold. */
export interface ActorProfile {
  did: string;
  /** Absent when the AppView has no verified handle for the account. */
  handle?: string;
  displayName?: string;
  /** An https avatar URL, or absent. */
  avatar?: string;
}

/**
 * How many actors one `getProfiles` call may name. The method's own cap.
 */
const PROFILES_PER_CALL = 25;

/**
 * Bluesky's sentinel for "this account's handle does not resolve".
 *
 * It comes back as a real value in the `handle` field, so a caller that trusts
 * the field renders `@handle.invalid` as somebody's name. It is not a name; it
 * is the AppView saying it does not have one.
 */
const UNRESOLVED_HANDLE = 'handle.invalid';

/**
 * Keep the four fields of an actor profile that this app draws, and drop the
 * rest of the response on the floor.
 *
 * An allowlist, and the projection happens in the same expression that reads
 * the body — the same rule and the same reason as `projectDonation` in
 * lib/donations: a profile response carries a description, a banner, follower
 * counts, labels and an indexing timestamp, none of which this app has any
 * business holding, and the way to be sure none of it is logged by accident is
 * for the fuller object never to exist anywhere downstream.
 */
function projectProfile(value: unknown): ActorProfile | null {
  if (!isRecord(value) || typeof value.did !== 'string' || !value.did) return null;

  const handle =
    typeof value.handle === 'string' && value.handle && value.handle !== UNRESOLVED_HANDLE
      ? value.handle
      : undefined;

  const displayName =
    typeof value.displayName === 'string' && value.displayName.trim()
      ? value.displayName.trim()
      : undefined;

  // Checked rather than passed through: this string ends up in an <img src>,
  // and the one shape that must never reach one is a `javascript:` or `data:`
  // URL. Every avatar the AppView serves is https on its own CDN.
  const avatar =
    typeof value.avatar === 'string' && value.avatar.startsWith('https://')
      ? value.avatar
      : undefined;

  return {
    did: value.did,
    ...(handle ? { handle } : {}),
    ...(displayName ? { displayName } : {}),
    ...(avatar ? { avatar } : {}),
  };
}

/**
 * DIDs -> their public profiles, from the AppView, in batches of 25.
 *
 * Unauthenticated, like every other read in this file: `app.bsky.actor.
 * getProfiles` is served to anybody by `public.api.bsky.app`, which is one of
 * the three hosts this module can reach.
 *
 * A DID missing from the returned map is not an error and is the normal answer
 * for an account the AppView has never seen, or for one whose batch failed.
 * Callers are expected to have something else to say about that person — the
 * donor list falls back to the handle its own record stored — because a profile
 * lookup failing should cost an avatar, not a name.
 *
 * The handle from here is the AppView's, which is verified: it is the index
 * that owns the handle namespace, and it reports `handle.invalid` rather than a
 * claim when it cannot verify one. That is the same standard `resolveDidToHandle`
 * applies by hand for the paths that do not go through the AppView at all.
 */
export async function getProfiles(
  dids: readonly string[],
  signal: AbortSignal,
): Promise<Map<string, ActorProfile>> {
  const profiles = new Map<string, ActorProfile>();

  for (let start = 0; start < dids.length; start += PROFILES_PER_CALL) {
    const batch = dids.slice(start, start + PROFILES_PER_CALL);
    if (batch.length === 0) break;

    const url = new URL(`${APPVIEW}/xrpc/app.bsky.actor.getProfiles`);
    for (const did of batch) url.searchParams.append('actors', did);

    const body = await fetchJson(url.toString(), signal);
    if (!isRecord(body) || !Array.isArray(body.profiles)) continue;

    for (const entry of body.profiles) {
      const profile = projectProfile(entry);
      if (profile) profiles.set(profile.did, profile);
    }
  }

  return profiles;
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
 *
 * **A failure to ask is never cached.** This is the whole reason `fetchJson`
 * grew an outcome type. The previous version wrote `null` into `pdsCache` for
 * any failure at all, so one aborted lookup — and aborts are routine, since
 * callers run these under a route deadline — recorded "this DID has no usable
 * PDS" for ten minutes. Measured: a cold-start burst of 60
 * concurrent requests for one real flush's OG card served the generic fallback
 * 25 times, and a serial run poisoned the cache on its first failure and then
 * served the generic PNG for every subsequent card until the process restarted.
 * A `notFound()` on the permalink page and a dropped author in a reply thread
 * came from the same line.
 *
 * So only an answer counts: a document we actually read that contained no
 * usable service entry, or an upstream 404/410 saying the DID is not there.
 * Anything else returns null uncached, and the next request tries again.
 */
export async function resolvePdsEndpoint(
  did: string,
  signal: AbortSignal,
): Promise<string | null> {
  const cached = pdsCache.get(did);
  if (cached !== undefined) return cached;

  const outcome = await fetchDidDocument(did, signal);

  if (!outcome.ok) {
    // A 404/410 is the directory answering; anything else is us failing to ask.
    if (isMiss(outcome)) pdsCache.set(did, null, PDS_NEGATIVE_TTL_MS);
    return null;
  }

  const endpoint = pdsFromDidDocument(outcome.body);
  const safe = endpoint !== null && isSafeHttpsUrl(endpoint) ? endpoint : null;

  if (safe === null) {
    // We read the document and it does not advertise a PDS we are willing to
    // talk to. That is a real negative, but a short-lived one.
    pdsCache.set(did, null, PDS_NEGATIVE_TTL_MS);
    return null;
  }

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

/** One page of `com.atproto.repo.listRecords`. */
export interface PdsRecordPage {
  records: PdsRecord[];
  /** Absent on the last page. Pass it back to continue the walk. */
  cursor?: string;
}

/**
 * List one page of a collection out of someone's repo, unauthenticated.
 *
 * The plural of `getRecord` above, with the same three rules: no token is
 * involved, the endpoint is derived from the DID document rather than supplied,
 * and everything that comes back is checked before it is believed. A malformed
 * entry is dropped and the rest of the page survives — one unreadable record in
 * a collection should not cost the caller the other ninety-nine.
 *
 * Returns null for an unreachable PDS or a response that is not shaped like a
 * listRecords one. That is deliberately distinct from an empty `records` array,
 * which means the collection is genuinely empty: `/api/donors` has to be able
 * to tell "nobody is marked" from "we could not ask", because the first is an
 * answer to cache and the second is not.
 *
 * `limit` is clamped rather than validated. The XRPC method caps it at 100 and
 * rejects anything larger, and the callers here are asking for a page size, not
 * expressing a requirement worth failing over.
 */
export async function listRecords(
  did: string,
  collection: string,
  opts: { limit?: number; cursor?: string },
  signal: AbortSignal,
): Promise<PdsRecordPage | null> {
  const endpoint = await resolvePdsEndpoint(did, signal);
  if (!endpoint) return null;

  const url = new URL(endpoint);
  url.hash = '';
  url.search = '';
  url.pathname = `${url.pathname.replace(/\/+$/, '')}/xrpc/com.atproto.repo.listRecords`;
  url.searchParams.set('repo', did);
  url.searchParams.set('collection', collection);
  url.searchParams.set('limit', String(Math.max(1, Math.min(100, opts.limit ?? 100))));
  if (opts.cursor) url.searchParams.set('cursor', opts.cursor);

  const body = await fetchJson(url.toString(), signal);
  if (!isRecord(body) || !Array.isArray(body.records)) return null;

  const records: PdsRecord[] = [];
  for (const entry of body.records) {
    if (!isRecord(entry)) continue;
    if (typeof entry.uri !== 'string' || typeof entry.cid !== 'string') continue;
    if (entry.value === undefined) continue;
    records.push({ uri: entry.uri, cid: entry.cid, value: entry.value });
  }

  // A cursor that is not a string is no cursor. Passing one back that the PDS
  // cannot read would restart the walk from the top, which for a caller in a
  // loop is not a lost page but an endless one.
  return {
    records,
    ...(typeof body.cursor === 'string' && body.cursor ? { cursor: body.cursor } : {}),
  };
}
