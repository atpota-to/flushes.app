'use client';

import { useEffect, useRef, useState } from 'react';
import LiveOdometer from './LiveOdometer';
import { fetchJson, isAbortError } from '@/lib/fetch-json';
import { useFlushStream } from '@/lib/useFlushStream';

/**
 * Every flush ever posted, rolling as more arrive.
 *
 * This is the home masthead's old counter, which lost its slot to the
 * fundraiser bar and left `LiveOdometer` in the tree with no caller. About is a
 * better home for it than the masthead ever was: the page's first card explains
 * that a flush is a record on an open network, and the number above it is that
 * network being read live. Nothing else on the page can show that.
 *
 * The counter is two numbers rather than one, because they arrive from
 * different places and in either order. `seed` is the count the index held when
 * the page loaded; `delta` is everything the socket has seen since. Keeping
 * them apart means a create that lands before the seed does is not lost (it is
 * already in the delta when the seed shows up), and it makes "no seed ever
 * arrived" distinguishable from a genuine zero.
 */
export default function FlushTicker() {
  const [seed, setSeed] = useState<number | null>(null);
  const [seedFailed, setSeedFailed] = useState(false);
  const [delta, setDelta] = useState(0);

  /**
   * Which flushes have already moved the counter, and in which direction.
   *
   * Jetstream is opened without a cursor so it does not replay, but the socket
   * is torn down and rebuilt whenever the tab is hidden and shown again, and a
   * duplicated frame across that seam would otherwise count a flush twice. One
   * entry per URI, holding the last delta applied to it: a create after a
   * delete is a real change and still counts, a repeat of what we already
   * applied does not.
   */
  const streamDeltas = useRef<Map<string, 1 | -1>>(new Map());

  const applyStreamDelta = (uri: string, direction: 1 | -1) => {
    if (streamDeltas.current.get(uri) === direction) return;
    streamDeltas.current.set(uri, direction);
    setDelta((current) => current + direction);
  };

  // Count handlers only. No onCreate, deliberately: it is what makes the stream
  // resolve a handle per new author, and this component renders no author.
  useFlushStream({
    onCountCreate: (uri) => applyStreamDelta(uri, 1),
    onCountDelete: (uri) => applyStreamDelta(uri, -1),
  });

  // Seed the counter. Once, on mount: /api/bluesky/stats is memoised for five
  // minutes server-side, so re-seeding later would sometimes hand back a
  // *smaller* number than the one on screen and the odometer would roll
  // backwards. The socket is what keeps it current from here.
  useEffect(() => {
    const controller = new AbortController();

    void (async () => {
      try {
        const data = await fetchJson<{ totalCount?: number }>('/api/bluesky/stats', {
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        if (typeof data.totalCount === 'number' && Number.isFinite(data.totalCount)) {
          setSeed(Math.max(0, Math.floor(data.totalCount)));
        } else {
          setSeedFailed(true);
        }
      } catch (err) {
        if (isAbortError(err) || controller.signal.aborted) return;
        // A counter is not worth a banner. Without a seed there is no honest
        // number to show, so the odometer simply does not appear.
        console.error('Failed to seed the flush counter:', err);
        setSeedFailed(true);
      }
    })();

    return () => controller.abort();
  }, []);

  // A counter stuck at zero is a worse answer than no counter.
  if (seedFailed) return null;

  return (
    <LiveOdometer
      value={seed === null ? 0 : Math.max(0, seed + delta)}
      label="flushes and counting"
      loading={seed === null}
    />
  );
}
