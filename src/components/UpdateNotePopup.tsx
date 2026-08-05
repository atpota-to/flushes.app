'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import EntranceNote from './EntranceNote';
import styles from './UpdateNotePopup.module.css';
import { useEntranceConfig } from '@/lib/useEntranceConfig';
import { useBodyScrollLock } from '@/lib/useBodyScrollLock';
import {
  NOTE_STORAGE_KEY,
  VISITOR_STORAGE_KEY,
  shouldShowNote,
} from '@/lib/entrance';

/**
 * The what's-new note, as a popup on the feed.
 *
 * The note was designed to be taped to the entrance door, and the door is not
 * shipping yet — see ENTRANCE_ENABLED. The notes themselves are ready, are
 * published from /admin, and have nowhere to appear, so they appear here
 * instead: the same paper, dropped over the page rather than stuck to a slab.
 *
 * Who sees it, and this is the whole rule: somebody who has been here before
 * and has not already dismissed this particular note. A first-time visitor is
 * shown nothing at all — they have not missed anything, and a changelog is a
 * strange way to say hello — but their arrival is recorded, along with
 * whichever note is current, so the next one they get is genuinely the next
 * one.
 *
 * Everything about the failure path leaves the page alone. No note, no
 * storage, a browser in private mode, a settings read that never lands: all of
 * them mean no popup, which is the same as the page has always been.
 */

/** Long enough for the card to fall out of frame. Matches `noteOut`. */
const LEAVE_MS = 320;

export default function UpdateNotePopup() {
  const { note } = useEntranceConfig();

  /**
   * Whether this browser has been here before, or null until storage has been
   * read. Null matters: the note can arrive before the answer does, and
   * showing a popup to somebody who might be a first-time visitor because the
   * effects happened to run in that order is exactly the bug this guards.
   */
  const [returning, setReturning] = useState<boolean | null>(null);
  const [open, setOpen] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const cardRef = useRef<HTMLDivElement | null>(null);
  const leaveTimer = useRef<number | null>(null);

  useBodyScrollLock(open);

  /* Read once, and record the arrival while we are here. Before any note has
     been looked at, so a first-time visitor is settled as one no matter how
     long the settings take to come back. */
  useEffect(() => {
    try {
      const known = window.localStorage.getItem(VISITOR_STORAGE_KEY) === '1';
      if (!known) window.localStorage.setItem(VISITOR_STORAGE_KEY, '1');
      setReturning(known);
    } catch {
      /* No storage means no way to tell a returning visitor from a new one,
         and the safe answer to "should I interrupt this person" is no. */
      setReturning(false);
    }
  }, []);

  useEffect(() => {
    if (returning === null || !note) return;

    /* A first-time visitor is shown nothing and, deliberately, has nothing
       recorded for them either — so the note is still waiting on their second
       visit.
     *
     * The tempting alternative is to mark the current note as read for them,
     * on the grounds that it is not news to somebody who has just arrived.
     * That is wrong on the day this ships: nobody has a visitor marker yet, so
     * every existing user's next visit reads as a first one, and the first
     * note ever published would be silently swallowed by every browser it
     * reached. Waiting a visit costs a new arrival one changelog they did not
     * need; the other way costs everybody the note. */
    if (!returning) return;

    let lastSeen: string | null = null;
    try {
      lastSeen = window.localStorage.getItem(NOTE_STORAGE_KEY);
    } catch {
      return;
    }
    if (shouldShowNote(note, true, lastSeen)) setOpen(true);
  }, [note, returning]);

  /* The card takes focus when it lands, so the close button is one Tab away
     and a screen reader is told what just appeared. */
  useEffect(() => {
    if (open) cardRef.current?.focus();
  }, [open]);

  useEffect(
    () => () => {
      if (leaveTimer.current !== null) window.clearTimeout(leaveTimer.current);
    },
    [],
  );

  /**
   * Dismiss, remembering it.
   *
   * The note is written down before the animation rather than after it: the
   * one thing that must not happen is a visitor closing this and meeting it
   * again on the next page, and a tab closed mid-exit should still count as
   * read.
   */
  const close = useCallback(() => {
    if (leaving) return;
    if (note) {
      try {
        window.localStorage.setItem(NOTE_STORAGE_KEY, note.uri);
      } catch {
        // Storage is gone. They see it once more; that is the whole cost.
      }
    }
    setLeaving(true);
    leaveTimer.current = window.setTimeout(() => {
      setOpen(false);
      setLeaving(false);
    }, LEAVE_MS);
  }, [leaving, note]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') close();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, close]);

  if (!open || !note) return null;

  return (
    <div
      className={`${styles.scrim} ${leaving ? styles.leaving : ''}`}
      /* Clicking off it is a dismissal, the same as the button. The note is
         an announcement rather than a decision, so there is nothing here that
         wants confirming. */
      onClick={close}
    >
      <div
        className={styles.card}
        role="dialog"
        aria-modal="true"
        aria-label={note.title}
        tabIndex={-1}
        ref={cardRef}
        onClick={(event) => event.stopPropagation()}
      >
        <span className={styles.tape} aria-hidden="true" />
        <EntranceNote note={note} onClose={close} closeLabel="Got it" />
      </div>
    </div>
  );
}
