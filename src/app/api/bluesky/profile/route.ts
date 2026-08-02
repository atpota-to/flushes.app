/**
 * Server-side DID -> handle resolution.
 *
 * The nav bar resolves the signed-in user's handle in the browser first; this
 * route is the fallback for when that read is blocked (CORS, a network the
 * client can't reach). It is the only thing the app ever used this endpoint
 * for.
 *
 * It used to be a 722-line file. The 517-line GET handler had no callers at
 * all — it also carried a hardcoded special case for one specific user pinned
 * to their PDS hostname, and it was the only remaining reader of the Supabase
 * service-role key in the app. The POST handler accepted `pdsEndpoint`,
 * `accessToken` and `dpopToken` from the caller, interpolated the endpoint
 * into a fetch URL, sent the caller's tokens to it and relayed the response
 * back: an unauthenticated SSRF primitive that let anyone make this server
 * issue requests to hosts they chose and read the replies. The one real caller
 * passed `pdsEndpoint: null` and the literal string 'placeholder' for both
 * tokens, so the authenticated call it performed always failed and the handler
 * fell through to returning the PLC-resolved handle anyway.
 *
 * So the endpoint now does exactly that one job, takes no URL and no
 * credentials from the caller, and only ever talks to two well-known hosts.
 */

import { NextRequest, NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

const PLC_DIRECTORY = 'https://plc.directory';
const APPVIEW = 'https://public.api.bsky.app';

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
 */
function didWebDocUrl(did: string): string | null {
  const rest = did.slice('did:web:'.length);
  if (!rest || rest.includes(':')) return null;
  const host = decodeURIComponent(rest);
  // Reject anything that isn't a plain public hostname.
  if (!/^[a-z0-9.-]+$/i.test(host) || host.startsWith('localhost')) return null;
  return `https://${host}/.well-known/did.json`;
}

async function fetchJson(url: string, signal: AbortSignal): Promise<any | null> {
  try {
    const res = await fetch(url, { signal, headers: { accept: 'application/json' } });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

/** Read the claimed handle out of the DID document. */
async function claimedHandle(did: string, signal: AbortSignal): Promise<string | null> {
  if (did.startsWith('did:plc:')) {
    const doc = await fetchJson(`${PLC_DIRECTORY}/${encodeURIComponent(did)}/data`, signal);
    return doc ? handleFromAka(doc.alsoKnownAs) : null;
  }
  if (did.startsWith('did:web:')) {
    const url = didWebDocUrl(did);
    if (!url) return null;
    const doc = await fetchJson(url, signal);
    return doc ? handleFromAka(doc.alsoKnownAs) : null;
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
  const data = await fetchJson(
    `${APPVIEW}/xrpc/com.atproto.identity.resolveHandle?handle=${encodeURIComponent(handle)}`,
    signal,
  );
  return Boolean(data && data.did === did);
}

export async function POST(request: NextRequest) {
  let did: unknown;
  try {
    ({ did } = await request.json());
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  if (typeof did !== 'string' || !did.startsWith('did:') || did.length > 256) {
    return NextResponse.json({ error: 'Expected a DID' }, { status: 400 });
  }

  // Don't let a slow upstream hold a serverless invocation open.
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);

  try {
    const handle = await claimedHandle(did, controller.signal);
    if (!handle) {
      return NextResponse.json({ did, handle: null });
    }

    const verified = await handleResolvesTo(handle, did, controller.signal);
    return NextResponse.json({ did, handle: verified ? handle : null });
  } finally {
    clearTimeout(timeout);
  }
}
