'use client';

import Link from 'next/link';
import { MessageSquare } from 'lucide-react';
import styles from './FeedbackItem.module.css';
import VoteControl from './VoteControl';
import StatusChip from './StatusChip';
import { authorName, discussionPath, scoreOf, type BoardItem } from '@/lib/feedback';
import type { VoteDirection } from '@/lib/feedback-client';
import { formatRelativeTime } from '@/lib/time-utils';

/**
 * One suggestion, as a row on the board.
 *
 * The whole card is a link to the permalink and the vote control is a pair of
 * buttons inside it, which is a nesting HTML does not allow — an `<a>` cannot
 * contain a `<button>` and browsers repair the markup by hoisting one out,
 * which is how a "clickable card" ends up with a vote arrow that navigates.
 *
 * So the link is a single absolutely-positioned overlay covering the card, and
 * everything interactive sits above it on the z axis. That keeps one link in
 * the accessibility tree, named by the title, and leaves the arrows as real
 * buttons that a keyboard reaches in order. The alternative — a click handler
 * on a div — gives up the middle-click, the right-click menu, the status bar
 * preview and the ability to open a suggestion in a new tab, all of which are
 * things people do with a list of links.
 */
export default function FeedbackItem({
  item,
  held,
  pending,
  signedIn,
  onVote,
}: {
  item: BoardItem;
  held: VoteDirection;
  pending: boolean;
  signedIn: boolean;
  onVote: (direction: 'up' | 'down') => void;
}) {
  const href = discussionPath(item.uri, item.author.handle);
  const name = authorName(item.author);

  return (
    <article className={styles.item}>
      {/* The overlay link. Rendered first so that everything after it paints on
          top without needing a z-index of its own, and given the title as its
          accessible name so a screen reader's link list reads as a list of
          suggestions rather than of "read more". */}
      {href && (
        <Link href={href} className={styles.overlay} aria-label={item.title} data-sound="tap" />
      )}

      <div className={styles.vote}>
        <VoteControl
          score={scoreOf(item)}
          held={held}
          pending={pending}
          signedIn={signedIn}
          onVote={onVote}
          label={item.title}
          compact
        />
      </div>

      <div className={styles.body}>
        <h3 className={styles.title}>{item.title}</h3>

        {/* Two lines and then a fade, not a truncation at a character count:
            the board is an index and the permalink is the document. A count
            would cut mid-word at one width and mid-sentence at another. */}
        {item.body && <p className={styles.excerpt}>{item.body}</p>}

        <div className={styles.meta}>
          {item.status && <StatusChip state={item.status.state} />}

          {item.tags.map((tag) => (
            <span key={tag} className={styles.tag}>
              {tag}
            </span>
          ))}

          {item.replyCount > 0 && (
            <span className={styles.count}>
              <MessageSquare size={13} aria-hidden="true" />
              {item.replyCount}
              <span className={styles.srOnly}>
                {item.replyCount === 1 ? ' reply' : ' replies'}
              </span>
            </span>
          )}

          {/* Above the overlay so the handle is its own link. A row on a board
              is two destinations — the suggestion and the person — and folding
              the second into the first is how you lose the ability to go and
              see who is asking. */}
          <span className={styles.byline}>
            {item.author.handle ? (
              <Link
                href={`/profile/${item.author.handle}`}
                className={styles.author}
                data-sound="tap"
              >
                {name}
              </Link>
            ) : (
              <span className={styles.author}>{name}</span>
            )}
            {item.createdAt && (
              <>
                {' · '}
                <time dateTime={item.createdAt}>{formatRelativeTime(item.createdAt)}</time>
              </>
            )}
          </span>
        </div>
      </div>
    </article>
  );
}
