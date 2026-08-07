'use client';

import { useCallback, useMemo, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import styles from './FeedbackThread.module.css';
import StatusChip from './StatusChip';
import VoteControl from './VoteControl';
import { Skeleton } from './Skeleton';
import { useAuth } from '@/lib/auth-context';
import { useJsonQuery } from '@/lib/fetch-json';
import { useFeedbackVotes, voteDelta } from '@/lib/useFeedbackVotes';
import { SCOPE_UPGRADE_REQUIRED } from '@/lib/scope-error';
import { formatRelativeTime } from '@/lib/time-utils';
import { authorName, scoreOf, type ThreadReply, type ThreadResponse } from '@/lib/feedback';
import { LIMITS, STATUS_META } from '@/lib/userinput';

/**
 * One suggestion, its status, and the conversation under it.
 *
 * The interactive half of `/feedback/[handle]/[rkey]`. The page around it is a
 * server component that resolves the handle and writes the metadata a crawler
 * reads; this fetches the live copy, because votes and replies change and a
 * page cached for a crawler should not be what a reader sees.
 *
 * ## Nesting stops at four
 *
 * The route returns the whole tree with a `depth` on every reply and this
 * indents by `min(depth, 3)`. That is a rendering decision and not a data one —
 * the thread is intact, and a reply nested nine deep still appears immediately
 * under its parent, just not nine indents in. Past about four levels the text
 * column on a phone is narrower than the indent that produced it, and a
 * conversation becomes a diagonal.
 */
export default function FeedbackThread({ uri }: { uri: string }) {
  const { isAuthenticated, session } = useAuth();
  const { votes, pending, error: voteError, cast } = useFeedbackVotes(session);

  const { data, loading, error, refetch } = useJsonQuery<ThreadResponse>(
    `/api/feedback/thread?uri=${encodeURIComponent(uri)}`,
  );

  // Replies written in this tab. Same reasoning as the board's optimistic
  // posting: the route is cached and Constellation lags, so a refetch would
  // very likely come back without the reply that was just accepted by a PDS.
  const [posted, setPosted] = useState<ThreadReply[]>([]);
  const [nudge, setNudge] = useState({ up: 0, down: 0 });
  const [replyingTo, setReplyingTo] = useState<string | null>(null);

  const discussion = data?.discussion ?? null;

  const replies = useMemo(() => {
    // The route's order is the thread's order and must not be re-sorted; see
    // lib/thread-order. So the fetched array is kept exactly as it arrived and
    // anything written in this tab that the fetch has not caught up with is
    // appended, which is where a brand-new reply belongs anyway. A reply the
    // fetch *has* caught up with is dropped from the optimistic list rather
    // than shown twice — the fetched copy has been through the content filter
    // and knows its real depth.
    const fetched = data?.replies ?? [];
    const known = new Set(fetched.map((reply) => reply.uri));
    return [...fetched, ...posted.filter((reply) => !known.has(reply.uri))];
  }, [data, posted]);

  const onVote = useCallback(
    async (direction: 'up' | 'down') => {
      if (!discussion) return;
      const held = votes.get(discussion.uri) ?? null;
      const next = held === direction ? null : direction;

      const result = await cast({ uri: discussion.uri, cid: discussion.cid }, direction);
      if (result !== next) return;

      const delta = voteDelta(held, next);
      setNudge((current) => ({ up: current.up + delta.up, down: current.down + delta.down }));
    },
    [cast, discussion, votes],
  );

  if (loading && !data) return <ThreadSkeleton />;

  if (!discussion) {
    return (
      <div className={styles.container}>
        <BackLink />
        <p className={styles.notice}>
          {data?.indexAvailable === false || error
            ? 'Couldn’t reach the index this page reads from. Try again in a moment.'
            : // A conditional rather than a hedge. Nothing here can tell a
              // deleted suggestion from an address that never held one, and
              // "it may have been withdrawn" says neither.
              'Nothing is at that address. If a suggestion was here, its author has deleted it.'}
        </p>
      </div>
    );
  }

  const held = votes.get(discussion.uri) ?? null;
  const score = scoreOf({
    upvotes: Math.max(0, discussion.upvotes + nudge.up),
    downvotes: Math.max(0, discussion.downvotes + nudge.down),
  });

  return (
    <div className={styles.container}>
      <BackLink />

      <article className={styles.card}>
        <div className={styles.head}>
          <VoteControl
            score={score}
            held={held}
            pending={pending.has(discussion.uri)}
            signedIn={isAuthenticated}
            onVote={(direction) => void onVote(direction)}
            label={discussion.title}
          />

          <div className={styles.headText}>
            <h1 className={styles.title}>{discussion.title}</h1>
            <p className={styles.byline}>
              {discussion.author.handle ? (
                <Link href={`/profile/${discussion.author.handle}`} className={styles.author}>
                  {authorName(discussion.author)}
                </Link>
              ) : (
                <span className={styles.author}>{authorName(discussion.author)}</span>
              )}
              {discussion.createdAt && (
                <>
                  {' · '}
                  <time dateTime={discussion.createdAt}>
                    {formatRelativeTime(discussion.createdAt)}
                  </time>
                </>
              )}
            </p>
          </div>
        </div>

        {discussion.body && <div className={styles.body}>{paragraphs(discussion.body)}</div>}

        {(discussion.tags.length > 0 || discussion.status) && (
          <div className={styles.chips}>
            {discussion.status && <StatusChip state={discussion.status.state} size="large" />}
            {discussion.tags.map((tag) => (
              <span key={tag} className={styles.tag}>
                {tag}
              </span>
            ))}
          </div>
        )}

        {/* The note is the board owner's actual answer, and it is the most
            useful thing on this page for whoever filed the suggestion. It gets
            its own block rather than a line under the chip, because "Not doing
            this" without a reason is worse than no status at all. */}
        {discussion.status?.note && (
          <aside className={styles.statusNote}>
            <p className={styles.statusNoteLabel}>
              {STATUS_META[discussion.status.state].label}
            </p>
            <div className={styles.statusNoteBody}>{paragraphs(discussion.status.note)}</div>
          </aside>
        )}

        {/* An image count, and not the images.
            The lexicon allows up to four blobs on a discussion and they live on
            the author's own PDS, so rendering them would mean this site
            fetching and serving arbitrary uploads from arbitrary servers —
            a different feature with a different set of problems, and one this
            app's composer does not offer either. Saying they exist is honest
            and costs nothing; a client that does render them, like
            userinput.app, shows the same record with its pictures. */}
        {discussion.imageCount > 0 && (
          <p className={styles.attachments}>
            {discussion.imageCount === 1
              ? '1 image is attached to this record. Flushes doesn’t display it.'
              : `${discussion.imageCount} images are attached to this record. Flushes doesn’t display them.`}
          </p>
        )}
      </article>

      <section className={styles.replies} aria-labelledby="replies-heading">
        <h2 id="replies-heading" className={styles.repliesHeading}>
          {replies.length === 0
            ? 'No replies yet'
            : replies.length === 1
              ? '1 reply'
              : `${replies.length} replies`}
        </h2>

        <div role="alert">{voteError && <p className={styles.error}>{voteError}</p>}</div>

        <ReplyComposer
          subject={{ uri: discussion.uri, cid: discussion.cid }}
          parent={null}
          onPosted={(reply) => {
            setPosted((current) => [...current, reply]);
            setReplyingTo(null);
          }}
        />

        <ul className={styles.replyList}>
          {replies.map((reply) => (
            <li
              key={reply.uri}
              className={styles.reply}
              // The capped depth, twice over and for two different consumers.
              // The custom property is arithmetic — the stylesheet multiplies
              // it by one indent step — and the data attribute is what CSS can
              // actually *select* on, because an attribute-substring match
              // against a serialised inline style is not something to build a
              // rule on. The cap itself lives here, in one expression, rather
              // than as four rules in the stylesheet.
              data-depth={Math.min(reply.depth, 3)}
              style={{ '--indent': Math.min(reply.depth, 3) } as React.CSSProperties}
            >
              <p className={styles.replyByline}>
                {reply.author.handle ? (
                  <Link href={`/profile/${reply.author.handle}`} className={styles.author}>
                    {authorName(reply.author)}
                  </Link>
                ) : (
                  <span className={styles.author}>{authorName(reply.author)}</span>
                )}
                {reply.createdAt && (
                  <>
                    {' · '}
                    <time dateTime={reply.createdAt}>{formatRelativeTime(reply.createdAt)}</time>
                  </>
                )}
              </p>

              <div className={styles.replyBody}>{paragraphs(reply.body)}</div>

              {isAuthenticated && (
                <button
                  type="button"
                  className={styles.replyButton}
                  data-sound="tap"
                  onClick={() => setReplyingTo(replyingTo === reply.uri ? null : reply.uri)}
                  aria-expanded={replyingTo === reply.uri}
                >
                  {replyingTo === reply.uri ? 'Cancel' : 'Reply'}
                </button>
              )}

              {replyingTo === reply.uri && (
                <ReplyComposer
                  subject={{ uri: discussion.uri, cid: discussion.cid }}
                  parent={{ uri: reply.uri, cid: reply.cid }}
                  autoFocus
                  onPosted={(written) => {
                    setPosted((current) => [...current, written]);
                    setReplyingTo(null);
                  }}
                />
              )}
            </li>
          ))}
        </ul>

        {data && data.total > replies.length && (
          <p className={styles.truncation}>
            Showing {replies.length} of {data.total}.{' '}
            <button type="button" className={styles.linkButton} onClick={refetch}>
              Reload
            </button>
          </p>
        )}
      </section>
    </div>
  );
}

/**
 * The reply box, used both at the top of the thread and inline under a reply.
 *
 * One component for both because the only difference is `parent`, and a second
 * copy with a different name is how the two composers end up with different
 * length limits.
 */
function ReplyComposer({
  subject,
  parent,
  autoFocus = false,
  onPosted,
}: {
  subject: { uri: string; cid: string };
  parent: { uri: string; cid: string } | null;
  autoFocus?: boolean;
  onPosted: (reply: ThreadReply) => void;
}) {
  const { isAuthenticated, session, reauthorize } = useAuth();
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!isAuthenticated || !session) {
    // Only at the top of the thread. Under a reply the button that opens this
    // is already hidden for a signed-out reader, so a second prompt there would
    // be one per reply on the page.
    return parent ? null : (
      <p className={styles.signedOut}>
        <Link href="/login" className={styles.signInLink}>
          Sign in
        </Link>{' '}
        to reply.
      </p>
    );
  }

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!body.trim() || busy) return;

    setBusy(true);
    setError(null);

    try {
      const { createFeedbackReply } = await import('@/lib/feedback-client');
      const written = await createFeedbackReply(session, { subject, parent, body });

      onPosted({
        uri: written.uri,
        cid: written.cid,
        author: { did: session.sub, handle: null, displayName: null, avatar: null },
        body: body.trim(),
        parentUri: parent?.uri ?? null,
        createdAt: new Date().toISOString(),
        // Placed one level in from whatever it answers, which for a top-level
        // reply is zero. The next fetch computes it properly; this is what
        // keeps the optimistic copy from jumping when it does.
        depth: parent ? 1 : 0,
      });
      setBody('');
    } catch (submitError) {
      setError(
        submitError instanceof Error && submitError.message
          ? submitError.message
          : 'Could not post that reply.',
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className={styles.replyForm} onSubmit={submit}>
      <textarea
        className={styles.replyField}
        value={body}
        placeholder={parent ? 'Reply to this' : 'Add something'}
        rows={parent ? 2 : 3}
        // eslint-disable-next-line jsx-a11y/no-autofocus
        autoFocus={autoFocus}
        maxLength={LIMITS.replyBody.bytes}
        onChange={(event) => setBody(event.target.value)}
        disabled={busy}
        aria-label={parent ? 'Reply to this reply' : 'Reply to this suggestion'}
      />

      <div className={styles.replyActions}>
        <button
          type="submit"
          className={styles.replySubmit}
          data-sound="bright"
          disabled={!body.trim() || busy}
        >
          {busy ? 'Posting…' : 'Reply'}
        </button>
      </div>

      <div role="alert">
        {error === SCOPE_UPGRADE_REQUIRED ? (
          <p className={styles.error}>
            Your session was never granted permission to reply on this board.{' '}
            <button
              type="button"
              className={styles.linkButton}
              onClick={() => {
                reauthorize(window.location.pathname).catch(() =>
                  setError('Could not reach your server. Try again in a moment.'),
                );
              }}
            >
              Approve it
            </button>
          </p>
        ) : (
          error && <p className={styles.error}>{error}</p>
        )}
      </div>
    </form>
  );
}

function BackLink() {
  return (
    <Link href="/feedback" className={styles.back} data-sound="tap">
      <ArrowLeft size={16} aria-hidden="true" />
      All feedback
    </Link>
  );
}

/**
 * Blank lines become paragraphs; nothing else is interpreted.
 *
 * Not Markdown, and deliberately so. This text came out of a stranger's
 * repository and the only safe amount of markup to render from one is none —
 * a link, an image or a raw HTML block from an arbitrary author is the whole
 * class of problem this app has no reason to take on for a feedback board.
 * Paragraph breaks are the one piece of structure people actually use when
 * writing several sentences, and they cost nothing to honour.
 */
function paragraphs(text: string) {
  return text
    .split(/\n{2,}/)
    .map((block) => block.trim())
    .filter(Boolean)
    .map((block, index) => <p key={index}>{block}</p>);
}

function ThreadSkeleton() {
  return (
    <div className={styles.container} aria-hidden="true">
      <div className={styles.card}>
        <div className={styles.head}>
          <Skeleton width="52px" height="72px" radius="16px" />
          <div className={styles.headText}>
            <Skeleton width="80%" height="1.6rem" />
            <Skeleton width="40%" height="0.9rem" />
          </div>
        </div>
        <Skeleton width="100%" height="0.9rem" />
        <Skeleton width="90%" height="0.9rem" />
      </div>
    </div>
  );
}
