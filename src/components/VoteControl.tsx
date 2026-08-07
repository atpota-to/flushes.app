'use client';

import Link from 'next/link';
import { ChevronDown, ChevronUp } from 'lucide-react';
import styles from './VoteControl.module.css';
import type { VoteDirection } from '@/lib/feedback-client';

/**
 * The two arrows and the number between them.
 *
 * Deliberately not a like button. A feedback board's job is to rank, and
 * ranking needs the negative half — "I do not want this" is information, and a
 * board that only counts enthusiasm shows the loudest request rather than the
 * most wanted one. The score can go below zero and is drawn as such.
 *
 * Stateless: it renders what it is told and reports presses. The store is
 * `useFeedbackVotes`, one per page, so the board and the permalink cannot
 * disagree about what somebody has voted for.
 *
 * Signed out, the arrows become one link to sign in. Not disabled buttons —
 * pressing something that does nothing and says nothing is worse than a control
 * that is honestly somewhere else, and a disabled arrow gives a keyboard user
 * nothing to focus and no explanation.
 */
export default function VoteControl({
  score,
  held,
  pending,
  onVote,
  signedIn,
  label,
  compact = false,
}: {
  score: number;
  held: VoteDirection;
  pending: boolean;
  onVote: (direction: 'up' | 'down') => void;
  signedIn: boolean;
  /** What is being voted on, for the accessible names. */
  label: string;
  /** The board row's size. False is the permalink header's. */
  compact?: boolean;
}) {
  const classes = [styles.control, compact ? styles.compact : ''].filter(Boolean).join(' ');

  if (!signedIn) {
    return (
      <Link
        href="/login"
        className={`${classes} ${styles.signedOut}`}
        // The number is the only thing worth reading here when signed out, and
        // the arrows are decoration around it, so the link is named for what it
        // does rather than being read out as "chevron up 12 chevron down".
        aria-label={`Sign in to vote on “${label}”`}
        data-sound="tap"
      >
        <ChevronUp size={compact ? 16 : 20} aria-hidden="true" />
        <span className={styles.score}>{score}</span>
        <ChevronDown size={compact ? 16 : 20} aria-hidden="true" />
      </Link>
    );
  }

  return (
    <div className={classes}>
      <button
        type="button"
        className={`${styles.arrow} ${held === 'up' ? styles.arrowActive : ''}`}
        // `aria-pressed` rather than a visual-only active state: the whole
        // meaning of this control is whether you have already pressed it, and
        // a colour change says that to exactly one kind of user.
        aria-pressed={held === 'up'}
        aria-label={`Upvote “${label}”`}
        disabled={pending}
        data-sound="tap"
        onClick={() => onVote('up')}
      >
        <ChevronUp size={compact ? 16 : 20} aria-hidden="true" />
      </button>

      {/* aria-live so the number is announced when it moves under a press the
          user just made, and polite so it waits for them to finish. The count
          is the feedback for the action; without this the only confirmation a
          screen-reader user gets is the button's own pressed state. */}
      <span className={styles.score} aria-live="polite">
        {score}
      </span>

      <button
        type="button"
        className={`${styles.arrow} ${held === 'down' ? styles.arrowActive : ''}`}
        aria-pressed={held === 'down'}
        aria-label={`Downvote “${label}”`}
        disabled={pending}
        data-sound="tap"
        onClick={() => onVote('down')}
      >
        <ChevronDown size={compact ? 16 : 20} aria-hidden="true" />
      </button>
    </div>
  );
}
