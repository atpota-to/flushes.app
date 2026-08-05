'use client';

import { useSyncExternalStore } from 'react';
import { parseDonorDids, parseDonorList, shuffled, type Donor } from './donors';

/**
 * Who is marked as a fundraiser donor, fetched once per page load however many
 * things ask.
 *
 * The same module-state-plus-subscription shape as `useFundraiserTotal`, and
 * for a sharper version of the same reason. There the callers were three
 * components; here it is every row in the feed. A hook that fetched per caller
 * would put one request per flush on screen against a route whose whole answer
 * is a list of a few dozen DIDs — the request-per-row shape the batch routes in
 * `/api/flush/*` exist to prevent, arrived at from the other direction.
 *
 * So the answer is a set, fetched once, and a row asks it a question it can
 * answer without touching the network: `dids.has(entry.authorDid)`.
 *
 * `useSyncExternalStore` rather than an effect: the store has to hand React the
 * same snapshot on the server and on the hydrating render, or the markup
 * disagrees with itself — and a sticker appearing on a row is exactly the kind
 * of disagreement that makes React throw the server's markup away.
 */

interface Snapshot {
  /** True until the first answer lands, success or failure. */
  loading: boolean;
  /** The DIDs with a verification record. Empty until the first answer. */
  dids: Set<string>;
  /**
   * The same people with a name and a face — what the thank-you surfaces draw.
   *
   * Shuffled once, here, when the answer lands. Two things follow from *here*
   * being the place:
   *
   *   - It is one order per page load, shared by every surface on it. A
   *     component that shuffled during its own render would draw a new order on
   *     every re-render, which is chips rearranging themselves under somebody
   *     reading them; one that shuffled in a `useMemo` would be resting on a
   *     hint React does not promise to honour.
   *   - Nothing is shuffled on the server. `getServerSnapshot` is the loading
   *     state and stays that way through hydration, so the markup React
   *     compares is the same on both sides and no random order can be the thing
   *     that makes them disagree.
   *
   * The route still answers newest first. That is a fact about when the records
   * were written and it stays true of the response; this is a display decision
   * about a row that shows four of six, and it is made where the display state
   * lives.
   */
  list: Donor[];
}

/**
 * One frozen empty set and one frozen empty list, reused.
 * `useSyncExternalStore` compares snapshots by identity, so a fresh `new Set()`
 * per read would re-render every subscriber on every render forever.
 */
const NONE: Set<string> = new Set();
const EMPTY: Donor[] = [];

const LOADING: Snapshot = { loading: true, dids: NONE, list: EMPTY };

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
      // The cachebuster is only ever set by an explicit refresh from /admin.
      // An ordinary page load should be served the CDN's copy: the list changes
      // by hand, a few times a fundraiser.
      const url = bustCache ? `/api/donors?_t=${Date.now()}` : '/api/donors';
      const res = await fetch(url, bustCache ? { cache: 'no-store' } : undefined);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      // Parsed on this side rather than trusted from the route — the same
      // check, against a body that may have been minted by an older deployment
      // and cached since. Which is not hypothetical for `donors`: a response
      // cached before the thank-you surfaces existed carries only `dids`, and
      // that parses to badges with an empty list, which is what the surfaces
      // already render nothing for.
      const body: unknown = await res.json();
      emit({
        loading: false,
        dids: parseDonorDids(body),
        list: shuffled(parseDonorList(body)),
      });
    } catch (error) {
      // No badges and no names. A verification is a thing this site says about
      // somebody else, and the honest answer to "we could not ask" is to say
      // nothing about them.
      console.error('Failed to load the donor verifications:', error);
      emit({ loading: false, dids: NONE, list: EMPTY });
    }
  })();

  return inflight;
}

function subscribe(onStoreChange: () => void): () => void {
  listeners.add(onStoreChange);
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

export function useDonors(): Snapshot {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}

/**
 * Ask again, past the cache.
 *
 * /admin calls this after marking or unmarking somebody, so the page that made
 * the change is the one place that sees it immediately rather than in five
 * minutes. Everybody else is on the cached copy, which is what the admin screen
 * says in words.
 */
export function refreshDonors(): Promise<void> {
  return load(true);
}
