'use client';

import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useId } from 'react';
import { useSheetDialog } from '@/lib/useSheetDialog';
import styles from './FlushSheet.module.css';

interface FlushSheetProps {
  isOpen: boolean;
  onClose: () => void;
  /** What the row said, restated at the top of the sheet. */
  flush: {
    emoji: string;
    /**
     * What to call the author, already written out: `authorName`'s `@handle` or
     * shortened DID, or "You" for a record this tab just wrote. The sheet does
     * not add the `@` itself — the feed passed a name that already had one and
     * the header read `@@handle`, and a sheet that prefixes blindly would put
     * an `@` on a DID, which is the thing `authorName` exists to avoid.
     */
    author: string;
    text: string;
    /** The row's own <time>, passed through so each surface keeps its format. */
    timestamp?: ReactNode;
  } | null;
  /** The engagement drawer, wired up by whichever page opened this. */
  children: ReactNode;
}

/**
 * A flush, opened.
 *
 * The feed used to answer a tap by growing the row — the drawer unfolded in
 * place, the rows below it moved down, and on a phone the thing you tapped was
 * frequently pushed off the top of the screen by the panel it had just opened.
 * A sheet does not move the page: it comes up over it, in the top layer, with
 * the feed held still behind it.
 *
 * The mechanics are `useSheetDialog`'s, which is the same primitive the composer
 * and the edit sheet already use — top layer, Tab trapped, Escape, focus
 * returned, and an exit that actually gets to run before `close()` lands. This
 * component is the panel, and it deliberately owns nothing about reactions or
 * replies: the drawer is passed in, so the feed, a profile and the permalink can
 * each wire their own data into the same sheet.
 */
export default function FlushSheet({ isOpen, onClose, flush, children }: FlushSheetProps) {
  const titleId = useId();

  const { dialogRef, panelRef, closing, portalTarget } = useSheetDialog({
    isOpen,
    // No initialFocus: the reply box is the only field in here and it is a long
    // way down the panel, so landing on it would scroll the flush itself out of
    // view and raise the keyboard over the reactions. The hook falls back to the
    // panel, which is the deliberate landing spot — see its own note.
  });

  if (!portalTarget) return null;

  return createPortal(
    <dialog
      ref={dialogRef}
      className={`${styles.dialog} ${closing ? styles.closing : ''}`}
      aria-labelledby={titleId}
      // Escape and the backdrop both mean "close"; without this the dialog
      // would close natively while React still thought it was open.
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClick={(event) => {
        if (event.target === dialogRef.current) onClose();
      }}
    >
      <div
        ref={panelRef}
        tabIndex={-1}
        className={`${styles.sheet} ${closing ? styles.closing : ''}`}
      >
        {/* The head stays; the body under it scrolls. A reply thread is as long
            as the conversation, and the way out of the sheet was scrolling away
            with it — so the close button was reachable only by scrolling back to
            where you started. It is two boxes rather than a sticky header
            because the panel paints a gradient over its whole surface, and a
            sticky bar has to repaint that surface to hide what passes under it. */}
        <div className={styles.head}>
          {/* The grab handle is decoration — this sheet is not draggable — but it
              is the one mark that says "this came up from the bottom and can go
              back down", and it costs nothing to draw. */}
          <div className={styles.grabber} aria-hidden="true" />

          <div className={styles.header}>
            <h2 id={titleId} className={styles.title}>
              {flush ? (
                <>
                  <span aria-hidden="true" className={styles.titleEmoji}>
                    {flush.emoji}
                  </span>
                  <span className={styles.titleText}>
                    {flush.author === 'You' ? 'You are' : `${flush.author} is`} flushing
                  </span>
                </>
              ) : (
                'Flush'
              )}
            </h2>
            <button
              type="button"
              className={styles.closeButton}
              onClick={onClose}
              aria-label="Close"
              data-sound="soft"
            >
              <svg
                viewBox="0 0 24 24"
                width="20"
                height="20"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.5"
                strokeLinecap="round"
                aria-hidden="true"
              >
                <line x1="18" y1="6" x2="6" y2="18" />
                <line x1="6" y1="6" x2="18" y2="18" />
              </svg>
            </button>
          </div>
        </div>

        <div className={styles.body}>
          {flush && (flush.text !== '' || flush.timestamp) && (
            <div className={styles.quote}>
              {flush.text !== '' && <p className={styles.quoteText}>{flush.text}</p>}
              {flush.timestamp && <div className={styles.quoteTime}>{flush.timestamp}</div>}
            </div>
          )}

          {children}
        </div>
      </div>
    </dialog>,
    portalTarget,
  );
}
