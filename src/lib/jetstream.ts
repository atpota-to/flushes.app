'use client';

/**
 * Jetstream WebSocket client, in the browser.
 *
 * The home page used to poll: a Refresh button, a `_t=` cachebuster to defeat
 * every cache between here and Postgres, and a comment reading
 * `// Removed auto-refresh to avoid excessive API calls`. Meanwhile the
 * firehose worker has always consumed this exact stream server-side — the app
 * was polling for data that is available as a push feed.
 *
 * Running the socket in the visitor's own browser costs this deployment
 * nothing: no serverless invocation, no Supabase egress, no rate limit to
 * share. And a status app that says "right now" in its name should not need a
 * Refresh button.
 *
 * Browser-only: WebSocket is a browser global, so callers must be behind a
 * 'use client' boundary.
 */

export const JETSTREAM_URL = 'wss://jetstream2.us-east.bsky.network/subscribe';

export type JetstreamOp = 'create' | 'update' | 'delete';

export type JetstreamCommit = {
  did: string;
  time_us: number;
  kind: 'commit';
  commit: {
    rev?: string;
    operation: JetstreamOp;
    collection: string;
    rkey: string;
    cid?: string;
    record?: Record<string, unknown>;
  };
};

export type JetstreamOpts = {
  wantedCollections?: string[];
  wantedDids?: string[];
  /** Defaults to all three; a feed wants deletes as much as creates. */
  wantedOps?: JetstreamOp[];
  cursor?: number;
};

type Disposer = () => void;

function buildUrl(opts: JetstreamOpts): string {
  const params = new URLSearchParams();
  for (const c of opts.wantedCollections ?? []) params.append('wantedCollections', c);
  for (const d of opts.wantedDids ?? []) params.append('wantedDids', d);
  if (opts.cursor) params.set('cursor', String(opts.cursor));
  const qs = params.toString();
  return qs ? `${JETSTREAM_URL}?${qs}` : JETSTREAM_URL;
}

/**
 * Open a Jetstream socket and call `onEvent` for each matching commit.
 * Returns a disposer that closes the socket and cancels any pending reconnect.
 *
 * Reconnect lives in exactly one place. The server-side worker used to schedule
 * a reconnect from both the 'error' and 'close' handlers, and since an error is
 * always followed by a close that doubled the number of live sockets on every
 * blip, with no backoff and no ceiling. Here 'error' only reports; 'close' is
 * the single reconnect path, with capped exponential backoff plus jitter so a
 * shared outage doesn't bring every open tab back in lockstep.
 */
export function createJetstreamConnection(
  opts: JetstreamOpts,
  onEvent: (evt: JetstreamCommit) => void,
  onStatus?: (status: 'open' | 'closed' | 'error') => void,
): Disposer {
  let disposed = false;
  let ws: WebSocket | null = null;
  let attempt = 0;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

  const allowedOps = new Set<JetstreamOp>(
    opts.wantedOps?.length ? opts.wantedOps : ['create', 'update', 'delete'],
  );

  function scheduleReconnect(): void {
    if (disposed || reconnectTimer) return;
    const base = Math.min(30_000, 1000 * 2 ** attempt);
    const delay = Math.round(base * (0.5 + Math.random()));
    attempt += 1;
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      connect();
    }, delay);
  }

  function connect(): void {
    if (disposed) return;

    try {
      ws = new WebSocket(buildUrl(opts));
    } catch {
      onStatus?.('error');
      scheduleReconnect();
      return;
    }

    ws.addEventListener('open', () => {
      // Only a connection that actually opened resets the backoff, so a tab
      // left open for days keeps reconnecting promptly instead of creeping
      // toward the ceiling.
      attempt = 0;
      onStatus?.('open');
    });

    ws.addEventListener('message', (e) => {
      if (disposed) return;
      try {
        if (typeof e.data !== 'string') return;
        const data = JSON.parse(e.data);
        if (
          data?.kind === 'commit' &&
          data.commit?.collection &&
          allowedOps.has(data.commit.operation)
        ) {
          onEvent(data as JetstreamCommit);
        }
      } catch {
        // Jetstream output is structured, but be defensive about schema drift:
        // one malformed frame must not kill the subscription.
      }
    });

    ws.addEventListener('error', () => {
      // Report only. 'close' always follows, and that is where reconnect lives.
      onStatus?.('error');
    });

    ws.addEventListener('close', () => {
      ws = null;
      onStatus?.('closed');
      scheduleReconnect();
    });
  }

  connect();

  return () => {
    disposed = true;
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    if (ws) {
      try {
        ws.close();
      } catch {
        // already closing
      }
      ws = null;
    }
  };
}
