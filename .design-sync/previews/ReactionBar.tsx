import { ReactionBar } from 'im-flushing';

const SUBJECT = {
  uri: 'at://did:plc:7hq2yzvk4m3n/im.flushing.record/3kv2p9qxwz1',
  cid: 'bafyreihq2yzvk4m3n2bd8xqmr9taf9klt3wvn6cehp5xnp8qrd2usyq',
};

const COUNTS = {
  reactions: 18,
  reactors: 14,
  replies: 3,
  byEmoji: [
    { emoji: '🚽', count: 7 },
    { emoji: '🧻', count: 5 },
    { emoji: '😌', count: 4 },
    { emoji: '💦', count: 2 },
  ],
};

const noop = () => {};

/** Signed in, nothing reacted yet — the picker in its resting state. */
export const Ready = () => (
  <div style={{ maxWidth: '44rem' }}>
    <ReactionBar
      subject={SUBJECT}
      counts={COUNTS}
      myReactionUri={null}
      myEmoji={null}
      onReact={noop}
      onUnreact={noop}
      signedIn
    />
  </div>
);

/** The viewer has already reacted — their emoji is marked, and pressing it takes it back. */
export const Reacted = () => (
  <div style={{ maxWidth: '44rem' }}>
    <ReactionBar
      subject={SUBJECT}
      counts={COUNTS}
      myReactionUri="at://did:plc:2bd8xqmr9taf/im.flushing.reaction/3kv3r7twy8m"
      myEmoji="🧻"
      onReact={noop}
      onUnreact={noop}
      signedIn
    />
  </div>
);

/** Signed out: the counts still read, but nothing can be pressed. */
export const SignedOut = () => (
  <div style={{ maxWidth: '44rem' }}>
    <ReactionBar
      subject={SUBJECT}
      counts={COUNTS}
      myReactionUri={null}
      myEmoji={null}
      onReact={noop}
      onUnreact={noop}
      signedIn={false}
    />
  </div>
);

/** No reactions on this flush yet. */
export const NoReactionsYet = () => (
  <div style={{ maxWidth: '44rem' }}>
    <ReactionBar
      subject={SUBJECT}
      counts={{ reactions: 0, reactors: 0, replies: 0, byEmoji: [] }}
      myReactionUri={null}
      myEmoji={null}
      onReact={noop}
      onUnreact={noop}
      signedIn
    />
  </div>
);

/**
 * `counts: null` is "we could not ask", not "nothing here" — a distinct state
 * from the empty tally above, and the bar has to not claim zero.
 */
export const CountsUnavailable = () => (
  <div style={{ maxWidth: '44rem' }}>
    <ReactionBar
      subject={SUBJECT}
      counts={null}
      myReactionUri={null}
      myEmoji={null}
      onReact={noop}
      onUnreact={noop}
      signedIn
    />
  </div>
);

/** The compact arrangement, for a feed row rather than a detail page. */
export const Compact = () => (
  <div style={{ maxWidth: '44rem' }}>
    <ReactionBar
      subject={SUBJECT}
      counts={COUNTS}
      myReactionUri={null}
      myEmoji={null}
      onReact={noop}
      onUnreact={noop}
      signedIn
      compact
    />
  </div>
);
