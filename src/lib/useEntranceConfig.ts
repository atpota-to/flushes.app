'use client';

import { useEffect, useState } from 'react';
import { fetchJson, isAbortError } from './fetch-json';
import { ENTRANCE_SNAPSHOT } from './entrance-snapshot';
import {
  isNewer,
  parseEntranceConfig,
  parseUpdateNote,
  type EntranceSnapshot,
} from './entrance';

/**
 * The front door's settings: the baked copy immediately, a newer one shortly.
 *
 * Two sources on purpose. The snapshot is compiled in, so it is available
 * during the first render and the blocking script in <head> can act on it
 * before anything paints. The route is a minute-cached read of the same
 * record, so a change published from /admin reaches people on their next visit
 * instead of on the next deploy.
 *
 * The live answer only wins if its `updatedAt` is genuinely newer. That is not
 * belt and braces: a deploy can land *after* a publish, in which case the
 * snapshot is the fresher of the two and adopting the route's answer would
 * quietly roll the door back.
 *
 * Everything about the failure path points the same way — an unreachable PDS,
 * a 500, a record full of nonsense — because the snapshot is always a valid
 * door and the worst outcome here is showing yesterday's.
 */
export function useEntranceConfig(): EntranceSnapshot {
  const [snapshot, setSnapshot] = useState<EntranceSnapshot>(ENTRANCE_SNAPSHOT);

  useEffect(() => {
    const controller = new AbortController();

    void (async () => {
      try {
        const data = await fetchJson<{ config?: unknown; note?: unknown }>(
          '/api/entrance',
          { signal: controller.signal },
        );
        if (!data.config) return;

        const config = parseEntranceConfig(data.config);
        if (!isNewer(config, ENTRANCE_SNAPSHOT.config)) return;

        const note =
          config.noteUri && data.note
            ? parseUpdateNote(config.noteUri, data.note)
            : null;
        setSnapshot({ config, note });
      } catch (error) {
        if (!isAbortError(error)) {
          /* Stay on the snapshot. It is a door either way. */
        }
      }
    })();

    return () => controller.abort();
  }, []);

  return snapshot;
}
