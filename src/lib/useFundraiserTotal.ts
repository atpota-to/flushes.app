'use client';

import { useSyncExternalStore } from 'react';
import { parseFundraiserTotal, type FundraiserTotal } from './fundraiser';

/**
 * The published total, fetched once per page load however many things ask.
 *
 * Three components want this number — the masthead bar, the same bar on
 * /donate, and the sentence beside it on /stats — and two of them can be on
 * screen at the same time. A hook that fetched per caller would make that two
 * requests for one answer, which is the request-per-row shape the batch routes
 * elsewhere in this app exist to prevent, in miniature.
 *
 * So the fetch is module state and the hook is a subscription to it. One
 * request per page load, shared by every consumer, and a component mounting
 * later gets the answer immediately rather than asking again.
 *
 * `useSyncExternalStore` rather than an effect and a context: the store has to
 * hand React the same snapshot on the server and on the hydrating render or the
 * markup disagrees with itself, and that is precisely the problem this hook is
 * built for. `serverSnapshot` is the loading state, always — the server has no
 * business fetching this for a page that is statically prerendered anyway.
 */

/** What the store currently knows. */
interface Snapshot {
  /** True until the first answer lands, success or failure. */
  loading: boolean;
  /** The figures, or null for "there is no total to show". */
  total: FundraiserTotal | null;
}

const LOADING: Snapshot = { loading: true, total: null };

/**
 * Held as one frozen object rather than two fields, because
 * `useSyncExternalStore` compares snapshots by identity: returning a fresh
 * object per read would re-render every subscriber on every render forever.
 */
let snapshot: Snapshot = LOADING;

/** The in-flight request, so a second subscriber joins it instead of racing it. */
let inflight: Promise<void> | null = null;

const listeners = new Set<() => void>();

function emit(next: Snapshot): void {
  snapshot = next;
  for (const listener of listeners) listener();
}

function load(bustCache = false): Promise<void> {
  if (inflight && !bustCache) return inflight;

  inflight = (async () => {
    try {
      // The cachebuster is only ever set by an explicit refresh. The route is
      // CDN-cached on purpose, and an ordinary page load should be served that
      // copy rather than reaching past it to somebody else's endpoint.
      const url = bustCache
        ? `/api/fundraiser/total?_t=${Date.now()}`
        : '/api/fundraiser/total';
      const res = await fetch(url, bustCache ? { cache: 'no-store' } : undefined);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const body: unknown = await res.json();
      const raw =
        typeof body === 'object' && body !== null
          ? (body as Record<string, unknown>).total
          : null;
      // Parsed again on this side rather than trusted from the route. The
      // check is cheap, it is the same function the route used, and it means a
      // cached response from an older deployment cannot put a half-shaped
      // object into a component that expects three fields.
      emit({ loading: false, total: parseFundraiserTotal(raw) });
    } catch (error) {
      // A missing total and an unreachable route are the same thing to every
      // reader of this store: no bar. Not worth a banner over a decoration.
      console.error('Failed to load the fundraiser total:', error);
      emit({ loading: false, total: null });
    }
  })();

  return inflight;
}

function subscribe(onStoreChange: () => void): () => void {
  listeners.add(onStoreChange);
  // Deliberately not cancelled when the last listener leaves. The request is
  // already out, it is a few hundred bytes, and letting it finish means a
  // component that mounts a moment later reads the answer instead of starting
  // a second one.
  void load();
  return () => {
    listeners.delete(onStoreChange);
  };
}

function getSnapshot(): Snapshot {
  return snapshot;
}

function getServerSnapshot(): Snapshot {
  return LOADING;
}

export function useFundraiserTotal(): Snapshot {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}

/**
 * Ask again, past the cache.
 *
 * /admin calls this after publishing a record. It deliberately does NOT just
 * write the saved figures into the store: the record is the fallback source
 * now, so what the site actually shows after a save depends on whether the
 * live read is working — and the one screen that must not lie about which
 * source won is the one whose whole job is watching that.
 *
 * So this re-asks the route and shows whatever it answers. If the live sync is
 * healthy, publishing a record correctly changes nothing on screen, and that
 * is the truth rather than a bug.
 */
export function refreshFundraiserTotal(): Promise<void> {
  return load(true);
}
