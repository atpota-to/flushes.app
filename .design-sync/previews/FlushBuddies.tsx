import { FlushBuddies } from 'im-flushing';

// A buddy is someone whose flushes keep landing within five minutes of this
// profile's. Once is a coincidence; twice or more is a habit — so syncCount
// is never 1 in real data.
const BUDDIES = [
  { did: 'did:plc:7hq2yzvk4m3n', handle: 'wren.bsky.social', syncCount: 34, lastSyncAt: '2026-08-03T07:12:00.000Z' },
  { did: 'did:plc:2bd8xqmr9taf', handle: 'marlow.bsky.social', syncCount: 21, lastSyncAt: '2026-08-02T22:40:00.000Z' },
  { did: 'did:plc:9klt3wvn6ceh', handle: 'juniper.bsky.social', syncCount: 12, lastSyncAt: '2026-07-31T06:58:00.000Z' },
  { did: 'did:plc:5xnp8qrd2usy', handle: null, syncCount: 6, lastSyncAt: '2026-07-29T19:03:00.000Z' },
  { did: 'did:plc:1cvj4tzm7bqk', handle: 'ollie.bsky.social', syncCount: 2, lastSyncAt: '2026-07-24T08:20:00.000Z' },
];

/** A profile with a full set of regulars. */
export const Regulars = () => <FlushBuddies buddies={BUDDIES} />;

/**
 * One buddy — the smallest list that means anything, since a single sync is
 * a coincidence and never gets here.
 */
export const JustOne = () => <FlushBuddies buddies={BUDDIES.slice(0, 1)} />;

/**
 * `handle: null` is a DID that hasn't resolved. The row still has to be
 * usable, so this shows only those.
 */
export const UnresolvedHandles = () => (
  <FlushBuddies buddies={BUDDIES.filter((b) => b.handle === null)} />
);

export const Loading = () => <FlushBuddies buddies={[]} loading />;

/** No regular sync-ups yet. */
export const Empty = () => <FlushBuddies buddies={[]} />;
