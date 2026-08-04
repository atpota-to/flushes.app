'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { X } from 'lucide-react';
import styles from './FirstFlushNote.module.css';
import { FLUSH_NOTE_ASK, FLUSH_NOTE_WHY } from '@/lib/fundraiser';

/**
 * Remembers that this device has been shown the line.
 *
 * Named like the other keys this app writes (`flushes-emoji-lift`), and
 * deliberately not scoped to an account: it is a promise about how often a
 * person is asked, and signing out and back in is not a reason to ask them
 * again.
 */
export const FIRST_FLUSH_NOTE_KEY = 'flushes-donate-note';

interface FirstFlushNoteProps {
  /** True once the visitor has posted a flush in this session. */
  show: boolean;
}

/**
 * One line, once, after somebody's first flush.
 *
 * This is the highest-goodwill moment the site has — the reader has just done
 * the thing they came to do — and it is also the easiest place in the app to
 * get greedy. So the whole component is a set of limits:
 *
 *   - It appears after an action, never on arrival, and never over anything.
 *     It is a row in the flow between the composer and the feed; nothing is
 *     covered, nothing is blocked, the feed does not move under a thumb that
 *     is already reaching for it.
 *   - It carries one sentence of context and one link. No second ask, no
 *     "share this too", no amount suggested.
 *   - It is shown once per device, ever. The flag is written the moment it
 *     appears rather than when it is dismissed, so closing the tab is as
 *     final as pressing the X — somebody who ignored it has answered.
 *
 * The flag is read in an effect rather than during render, which is what keeps
 * the server and client markup identical: localStorage does not exist on the
 * server, and a component that guesses at it hydrates into a mismatch. Nothing
 * is lost by waiting a tick, because this cannot appear until a person has
 * posted something.
 */
export default function FirstFlushNote({ show }: FirstFlushNoteProps) {
  /**
   * null while storage has not been read yet, which is a third state and not
   * the same as false: rendering during that window would flash the line at
   * somebody who has already dismissed it.
   */
  const [seen, setSeen] = useState<boolean | null>(null);
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    try {
      setSeen(window.localStorage.getItem(FIRST_FLUSH_NOTE_KEY) === '1');
    } catch {
      // Storage can be unavailable — private mode, a blocked third-party
      // context, a full quota. Treating that as "already seen" is the right
      // failure: an ask that cannot promise to stop is one that should not
      // start.
      setSeen(true);
    }
  }, []);

  const visible = show && seen === false && !dismissed;

  // Marked seen on appearance, not on dismissal. A reader who scrolls past it
  // and closes the tab has given an answer, and asking again next time would
  // make "once" mean "once per visit".
  useEffect(() => {
    if (!visible) return;
    try {
      window.localStorage.setItem(FIRST_FLUSH_NOTE_KEY, '1');
    } catch {
      // Nothing to do. Worst case it is shown once more on a device that
      // cannot remember anything; the alternative is not showing it at all.
    }
  }, [visible]);

  if (!visible) return null;

  return (
    // No role and no live region. It arrives in the same commit as the flush
    // the reader just posted, and interrupting a screen reader mid-confirmation
    // to read an advert is exactly the thing this component is written not to
    // do. It is an ordinary paragraph in the flow, and it is reachable by
    // reading on.
    <aside className={styles.note}>
      <p className={styles.copy}>
        {FLUSH_NOTE_WHY} {FLUSH_NOTE_ASK}{' '}
        <Link href="/donate" className={styles.link}>
          Read why
        </Link>
      </p>
      <button
        type="button"
        className={styles.dismiss}
        onClick={() => setDismissed(true)}
        aria-label="Dismiss"
      >
        <X size={18} aria-hidden="true" />
      </button>
    </aside>
  );
}
