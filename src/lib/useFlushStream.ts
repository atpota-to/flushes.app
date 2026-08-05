'use client';

import { useEffect, useRef, useState } from 'react';
import { createJetstreamConnection } from './jetstream';
import { FLUSHING_NSID } from './oauth/scopes';
import { moderateText } from './content-filter';
import { isAllowedEmoji } from './flush-emoji';
import type { FlushEntry } from './types/flush';

/**
 * Live flushes, straight from the network into the feed.
 *
 * The home page used to poll: a Refresh button, a `_t=` cachebuster, and a
 * comment reading `// Removed auto-refresh to avoid excessive API calls`. The
 * firehose worker has always consumed this same stream server-side, so the app
 * was polling an API for data that arrives as a push feed. The socket lives in
 * the visitor's browser, so this costs the deployment nothing.
 *
 * What this is NOT: a replacement for the initial fetch. Jetstream only carries
 * what happens from now on, so the page still loads its first page over HTTP
 * and this layers live events on top.
 */

export type FlushStreamStatus = 'connecting' | 'live' | 'offline';

/**
 * How long a failed resolution is remembered before the DID is asked about
 * again. See `handleCache`.
 */
const RESOLVE_MISS_TTL_MS = 60_000;

/**
 * DID -> handle, shared across mounts.
 *
 * Jetstream commits identify the author by DID only. Resolving goes through
 * /api/bluesky/profile, which checks the handle resolves back to the DID rather
 * than trusting the DID document's claim — the same verification the nav bar
 * and the worker use.
 *
 * Misses are cached as well, so a DID that cannot be resolved is not retried on
 * every one of its flushes — but they expire, where they used to be kept for
 * the life of the page. A miss is as often a slow plc.directory hitting the
 * route's five-second deadline as it is a DID with no verifiable handle, and
 * one such timeout against the viewer's *own* DID took their own flushes out of
 * the live feed until they reloaded: every subsequent write was skipped here,
 * so the row the feed had already put on screen was never confirmed and never
 * picked up its reaction counts or its number. A minute is long enough that a
 * genuinely unresolvable DID flushing repeatedly still costs one request.
 */
const handleCache = new Map<string, { handle: string | null; at: number }>();

async function resolveHandle(did: string, signal: AbortSignal): Promise<string | null> {
  const cached = handleCache.get(did);
  if (cached && (cached.handle !== null || Date.now() - cached.at < RESOLVE_MISS_TTL_MS)) {
    return cached.handle;
  }

  try {
    const res = await fetch('/api/bluesky/profile', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ did }),
      signal,
    });
    if (!res.ok) return null;
    const data = await res.json();
    const handle = typeof data.handle === 'string' && data.handle ? data.handle : null;
    handleCache.set(did, { handle, at: Date.now() });
    return handle;
  } catch {
    // Aborted or offline: don't poison the cache, so it retries next time.
    return null;
  }
}

type Handlers = {
  /**
   * A flush that is new to this client. Already filtered and handle-resolved.
   *
   * Optional, and the mirror of the note on the count handlers below: a caller
   * that only keeps a total does not need it. Leaving it off is not just tidy,
   * it is the difference between one socket and a stream of outbound requests
   * — `resolveHandle` below runs per new author, so a no-op passed here would
   * POST /api/bluesky/profile for every new flusher on the firehose to build
   * an entry nobody reads.
   */
  onCreate?: (entry: FlushEntry) => void;
  onUpdate?: (uri: string, text: string, emoji: string) => void;
  onDelete?: (uri: string) => void;
  /**
   * Every create and every delete in the collection, unfiltered — for a caller
   * keeping a running total rather than a list of rows.
   *
   * These exist because the two are not the same question, and answering the
   * counting one with the rendering handlers made the home page's odometer
   * drift downwards over a session. `onCreate` fires only for a flush that
   * survived `moderateText`, passed `isAllowedEmoji` *and* resolved a
   * handle; `onDelete` fires for every delete there is. The seed those deltas
   * are applied to counts index rows, which include the flushes those gates
   * drop — so such a flush contributed 0 when created and -1 when deleted, and
   * the number fell below the truth the longer the tab stayed open.
   *
   * Fired before any of the gates, so the two sides are symmetric. Optional:
   * a caller that only renders rows does not need them.
   */
  onCountCreate?: (uri: string) => void;
  onCountDelete?: (uri: string) => void;
};

export function useFlushStream({
  enabled = true,
  onCreate,
  onUpdate,
  onDelete,
  onCountCreate,
  onCountDelete,
}: Handlers & { enabled?: boolean }): { status: FlushStreamStatus } {
  const [status, setStatus] = useState<FlushStreamStatus>('connecting');

  // Handlers change identity on every render of the calling component. Holding
  // them in a ref means the subscription is opened once, rather than being torn
  // down and rebuilt — which would drop events and hammer Jetstream — while the
  // callbacks stay current.
  const handlers = useRef<Handlers>({
    onCreate,
    onUpdate,
    onDelete,
    onCountCreate,
    onCountDelete,
  });
  handlers.current = { onCreate, onUpdate, onDelete, onCountCreate, onCountDelete };

  // Hold the socket open only while the tab is actually being looked at.
  //
  // Jetstream's collection filter applies to commits only: identity and account
  // events stream unconditionally, measured at ~0.6 frames/s (~0.4 MiB per hour
  // per open tab). That is fine for a foreground reader and pure waste for a
  // tab left in the background for a day. On becoming visible again the feed is
  // refetched by the caller, so nothing is missed.
  const [visible, setVisible] = useState(true);
  useEffect(() => {
    const onChange = () => setVisible(document.visibilityState === 'visible');
    onChange();
    document.addEventListener('visibilitychange', onChange);
    return () => document.removeEventListener('visibilitychange', onChange);
  }, []);

  useEffect(() => {
    if (!enabled || !visible) return;

    const abort = new AbortController();

    const dispose = createJetstreamConnection(
      {
        wantedCollections: [FLUSHING_NSID],
        wantedOps: ['create', 'update', 'delete'],
        // Deliberately no cursor. Passing one makes Jetstream replay from that
        // point at roughly 90 frames/s — verified — so a tab reconnecting after
        // an absence would firehose backfill into the browser to recover a
        // handful of flushes. The HTTP fetch is the right tool for catching up;
        // this socket is only for what happens from here.
      },
      (evt) => {
        const { did, commit } = evt;
        if (commit.collection !== FLUSHING_NSID) return;

        const uri = `at://${did}/${commit.collection}/${commit.rkey}`;

        if (commit.operation === 'delete') {
          handlers.current.onCountDelete?.(uri);
          handlers.current.onDelete?.(uri);
          return;
        }

        const record = commit.record;
        if (!record) return;

        // Counted here, above the gates below and above the async handle
        // resolution, so that a create and its eventual delete are always the
        // same ±1 to a caller keeping a total. An update is not a new flush and
        // is deliberately not counted.
        if (commit.operation === 'create') {
          handlers.current.onCountCreate?.(uri);
        }

        // A counting-only caller is done: everything below builds a row, and
        // the resolution at the foot of this function is a network request per
        // author that has not been seen yet.
        if (!handlers.current.onCreate && !handlers.current.onUpdate) return;

        const raw = typeof record.text === 'string' ? record.text : '';
        const emoji = typeof record.emoji === 'string' ? record.emoji : '';

        // The same two gates the feed API applies server-side, and the same
        // masking. Without them a live flush could show something the HTTP feed
        // would never return, and the row would then change or vanish under the
        // reader on the next fetch — which is why this uses `moderateText`
        // rather than the hide check alone: the feed route asterisks profanity
        // on the way out, so a live row that did not would be rewritten a few
        // seconds later.
        const text = moderateText(raw);
        if (text === null) return;
        if (!isAllowedEmoji(emoji)) return;

        if (commit.operation === 'update') {
          handlers.current.onUpdate?.(uri, text, emoji);
          return;
        }

        // A caller that renders updates but not creates has nothing to do with
        // what the resolution below produces.
        if (!handlers.current.onCreate) return;

        // Creates need a handle before they can render, because the row links
        // to /profile/<handle>. Resolve first rather than showing a raw DID and
        // patching it: if resolution fails we simply skip the live insert and
        // the next fetch picks the flush up from the database, where the worker
        // has already resolved it.
        void (async () => {
          const handle = await resolveHandle(did, abort.signal);
          if (abort.signal.aborted || !handle) return;

          handlers.current.onCreate?.({
            // No database row exists yet, so the uri is the identity. FlushEntry
            // types id as string | number precisely because both occur.
            id: uri,
            uri,
            cid: commit.cid ?? '',
            authorDid: did,
            authorHandle: handle,
            text,
            emoji,
            createdAt:
              typeof record.createdAt === 'string'
                ? record.createdAt
                : new Date().toISOString(),
          });
        })();
      },
      (s) => setStatus(s === 'open' ? 'live' : s === 'closed' ? 'offline' : 'offline'),
    );

    return () => {
      abort.abort();
      dispose();
    };
  }, [enabled, visible]);

  return { status };
}
