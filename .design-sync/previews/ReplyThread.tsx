import { ReplyThread } from 'im-flushing';

const ROOT = {
  uri: 'at://did:plc:7hq2yzvk4m3n/im.flushing.record/3kv2p9qxwz1',
  cid: 'bafyreihq2yzvk4m3n2bd8xqmr9taf9klt3wvn6cehp5xnp8qrd2usyq',
};

const ref = (n: number) => ({
  uri: `at://did:plc:2bd8xqmr9taf/im.flushing.reply/3kv3r7twy8m${n}`,
  cid: `bafyreig${n}q2yzvk4m3n2bd8xqmr9taf9klt3wvn6cehp5xnp8qrd2us`,
});

// Tree order, as /api/flush/replies serves it — depth carries the nesting and
// the component does not re-sort.
const REPLIES = [
  {
    ...ref(1),
    authorDid: 'did:plc:2bd8xqmr9taf',
    authorHandle: 'marlow.bsky.social',
    text: 'Congratulations, genuinely.',
    emoji: '🎉',
    rootUri: ROOT.uri,
    parentUri: ROOT.uri,
    createdAt: '2024-05-15T09:14:00.000Z',
    depth: 0,
  },
  {
    ...ref(2),
    authorDid: 'did:plc:7hq2yzvk4m3n',
    authorHandle: 'wren.bsky.social',
    text: 'It was a whole thing. Thank you.',
    rootUri: ROOT.uri,
    parentUri: ref(1).uri,
    createdAt: '2024-05-15T09:21:00.000Z',
    depth: 1,
  },
  {
    ...ref(3),
    authorDid: 'did:plc:9klt3wvn6ceh',
    authorHandle: 'juniper.bsky.social',
    text: 'Adding this to the record.',
    emoji: '🧻',
    rootUri: ROOT.uri,
    parentUri: ref(1).uri,
    createdAt: '2024-05-15T10:02:00.000Z',
    depth: 1,
  },
  {
    ...ref(4),
    authorDid: 'did:plc:5xnp8qrd2usy',
    authorHandle: null,
    text: 'Solidarity.',
    rootUri: ROOT.uri,
    parentUri: ROOT.uri,
    createdAt: '2024-05-15T11:40:00.000Z',
    depth: 0,
  },
];

const onReply = async () => {};

/** A thread with nesting, an unresolved handle, and reply emoji. */
export const Threaded = () => (
  <div style={{ maxWidth: '44rem' }}>
    <ReplyThread root={ROOT} replies={REPLIES} signedIn onReply={onReply} />
  </div>
);

/**
 * The viewer's own replies get a delete control, which is what `viewerDid`
 * plus `onDelete` turn on.
 */
export const ViewersOwnReplies = () => (
  <div style={{ maxWidth: '44rem' }}>
    <ReplyThread
      root={ROOT}
      replies={REPLIES}
      signedIn
      viewerDid="did:plc:7hq2yzvk4m3n"
      onReply={onReply}
      onDelete={async () => {}}
    />
  </div>
);

/** Signed out — the thread reads, but the composer is not offered. */
export const SignedOut = () => (
  <div style={{ maxWidth: '44rem' }}>
    <ReplyThread root={ROOT} replies={REPLIES} signedIn={false} onReply={onReply} />
  </div>
);

/** Nothing said yet. */
export const NoReplies = () => (
  <div style={{ maxWidth: '44rem' }}>
    <ReplyThread root={ROOT} replies={[]} signedIn onReply={onReply} />
  </div>
);

/**
 * A write that failed. ReplyThread catches its own `onReply` rejection so it
 * can keep the draft in the box and explain, which is why `error` exists.
 */
export const WithError = () => (
  <div style={{ maxWidth: '44rem' }}>
    {/* One reply, not the full thread: the alert renders below the composer,
        and a four-deep thread pushes both past the bottom of the card. */}
    <ReplyThread
      root={ROOT}
      replies={REPLIES.slice(0, 1)}
      signedIn
      onReply={onReply}
      error="That reply didn't go through. Your draft is still here."
    />
  </div>
);

export const Loading = () => (
  <div style={{ maxWidth: '44rem' }}>
    <ReplyThread root={ROOT} replies={[]} signedIn loading onReply={onReply} />
  </div>
);
