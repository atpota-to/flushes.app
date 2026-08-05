/**
 * The front door as it stood when this was built.
 *
 * GENERATED. `scripts/snapshot-entrance.mjs` overwrites this during `prebuild`
 * by reading `im.flushing.entrance` out of the site account's repo. It is
 * committed rather than gitignored so the file always exists and always type
 * checks — a build with no network leaves whatever was here last, which is a
 * slightly old door rather than a broken one.
 *
 * The point of baking it: the blocking script in <head> needs to know whether
 * to cover the page, and the door needs to know its own face, before anything
 * has been fetched. A round trip there would be a flash of feed followed by a
 * door landing on it, which is the one thing an entrance must never do.
 *
 * The client checks for a newer record after mount — see lib/useEntranceConfig
 * — so publishing from /admin takes effect on the next visit rather than the
 * next deploy. The gap is the honest cost of the snapshot: for about a second
 * after a change, a visitor is looking at the previous door.
 */

import type { EntranceSnapshot } from './entrance';

export const ENTRANCE_SNAPSHOT: EntranceSnapshot = {
  config: {
    door: 'public',
    closed: false,
    closedTitle: 'Come back later',
    closedNote: 'the plumbing, not the protocol',
    noteUri: null,
    updatedAt: '1970-01-01T00:00:00.000Z',
  },
  note: null,
};
