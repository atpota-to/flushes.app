/**
 * Server-side DID -> handle resolution.
 *
 * Two callers, both in the browser and both asking the same question. The auth
 * context resolves the signed-in account's handle once per session — the nav
 * bar prints it and the feed stamps it onto a flush as it is written — and
 * `useFlushStream` resolves the author of each flush that arrives down
 * Jetstream, which carries DIDs and nothing else. Reading the DID document
 * client-side was the previous first attempt and is worse on both counts:
 * plc.directory is subject to CORS and doesn't cover did:web at all, and the
 * `alsoKnownAs` handle it hands back is a claim by whoever controls the DID
 * rather than proof, which is what `resolveDidToHandle` below verifies.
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
 *
 * The resolution itself moved to `src/lib/pds.ts` when the interaction routes
 * arrived: hydrating a reaction or a reply needs the same DID -> handle walk
 * and the same address rules, and a second copy of "verify the handle points
 * back at the DID" is precisely the kind of drift this route was cleaned up to
 * end. What is left here is argument validation, a deadline, and the response
 * envelope both callers above already expect.
 */

import { NextRequest, NextResponse } from 'next/server';
import { resolveDidToHandle } from '@/lib/pds';

export const dynamic = 'force-dynamic';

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

  // Don't let a slow upstream hold a serverless invocation open. The budget
  // covers both halves of the resolution — the DID document read and the
  // handle verification — because a caller waiting on a nav bar cares about
  // the total, not about either request individually.
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);

  try {
    const handle = await resolveDidToHandle(did, controller.signal);
    return NextResponse.json({ did, handle });
  } finally {
    clearTimeout(timeout);
  }
}
