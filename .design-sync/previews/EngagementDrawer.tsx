import { EngagementDrawer } from 'im-flushing';

const SUBJECT = {
  uri: 'at://did:plc:7hq2yzvk4m3n/im.flushing.record/3kv2p9qxwz1',
  cid: 'bafyreihq2yzvk4m3n2bd8xqmr9taf9klt3wvn6cehp5xnp8qrd2usyq',
};

const COUNTS = {
  reactions: 18,
  reactors: 14,
  replies: 2,
  byEmoji: [
    { emoji: '🚽', count: 7 },
    { emoji: '🧻', count: 5 },
    { emoji: '😌', count: 4 },
    { emoji: '💦', count: 2 },
  ],
};

const REPLIES = [
  {
    uri: 'at://did:plc:2bd8xqmr9taf/im.flushing.reply/3kv3r7twy8m1',
    cid: 'bafyreig1q2yzvk4m3n2bd8xqmr9taf9klt3wvn6cehp5xnp8qrd2us',
    authorDid: 'did:plc:2bd8xqmr9taf',
    authorHandle: 'marlow.bsky.social',
    text: 'Congratulations, genuinely.',
    emoji: '🎉',
    rootUri: SUBJECT.uri,
    parentUri: SUBJECT.uri,
    createdAt: '2026-08-03T09:14:00.000Z',
    depth: 0,
  },
  {
    uri: 'at://did:plc:9klt3wvn6ceh/im.flushing.reply/3kv3r7twy8m2',
    cid: 'bafyreig2q2yzvk4m3n2bd8xqmr9taf9klt3wvn6cehp5xnp8qrd2us',
    authorDid: 'did:plc:9klt3wvn6ceh',
    authorHandle: 'juniper.bsky.social',
    text: 'Adding this to the record.',
    rootUri: SUBJECT.uri,
    parentUri: SUBJECT.uri,
    createdAt: '2026-08-03T10:02:00.000Z',
    depth: 0,
  },
];

const noop = () => {};
const onReply = async () => {};

const base = {
  subject: SUBJECT,
  counts: COUNTS,
  replies: REPLIES,
  myReactionUri: null,
  myEmoji: null,
  onReact: noop,
  onUnreact: noop,
  onReply,
  signedIn: true,
};

/** Everything a flush collected: the reaction tally and the replies under it. */
export const Everything = () => (
  <div style={{ maxWidth: '44rem' }}>
    <EngagementDrawer {...base} />
  </div>
);

/** The viewer has reacted, and can take it back. */
export const ViewerReacted = () => (
  <div style={{ maxWidth: '44rem' }}>
    <EngagementDrawer
      {...base}
      myReactionUri="at://did:plc:2bd8xqmr9taf/im.flushing.reaction/3kv3r7twy8m"
      myEmoji="🧻"
      viewerDid="did:plc:2bd8xqmr9taf"
      onDeleteReply={async () => {}}
    />
  </div>
);

/** Signed out — readable, not actionable. */
export const SignedOut = () => (
  <div style={{ maxWidth: '44rem' }}>
    <EngagementDrawer {...base} signedIn={false} />
  </div>
);

/** Nothing yet: no reactions, no replies. */
export const Untouched = () => (
  <div style={{ maxWidth: '44rem' }}>
    <EngagementDrawer
      {...base}
      counts={{ reactions: 0, reactors: 0, replies: 0, byEmoji: [] }}
      replies={[]}
    />
  </div>
);

/**
 * `counts: null` is "we could not ask", not "nothing here" — the drawer must
 * not report zero when it simply failed to load the tally.
 */
export const CountsUnavailable = () => (
  <div style={{ maxWidth: '44rem' }}>
    <EngagementDrawer {...base} counts={null} />
  </div>
);

/** The reaction write failed. Reply failures never arrive here — see the prop's doc. */
export const ReactionError = () => (
  <div style={{ maxWidth: '44rem' }}>
    <EngagementDrawer {...base} error="That reaction didn't stick. Try again?" />
  </div>
);

/** `flat` for a surface that has already put the drawer inside its own card. */
export const Flat = () => (
  <div style={{ maxWidth: '44rem' }}>
    <EngagementDrawer {...base} flat />
  </div>
);

export const Loading = () => (
  <div style={{ maxWidth: '44rem' }}>
    <EngagementDrawer {...base} counts={null} replies={[]} loading />
  </div>
);
