'use client';

import React, { useCallback, useId, useRef } from 'react';
import { createPortal } from 'react-dom';
import styles from './SearchModal.module.css';
import ProfileSearch from './ProfileSearch';
import { useSheetDialog } from '@/lib/useSheetDialog';

interface SearchModalProps {
  isOpen: boolean;
  onClose: () => void;
}

/**
 * Profile search, on a surface of its own.
 *
 * The desktop bar used to carry the field inline, and it was the item paying
 * for everything else on the row: a 210px well that shrank to 110px whenever a
 * destination needed the space, which is narrower than most of the handles
 * anybody would type into it. It is a button up there now, and this is what the
 * button opens — one field, as wide as a handle actually is, with the
 * suggestion list under it.
 *
 * Anchored near the top rather than rising from the bottom edge like the
 * composer and the editor. Those two are forms you fill in; this is a palette
 * you type one thing into and leave, and the list it produces has to hang below
 * the field with room for five rows. Bottom-anchored, that list would have had
 * nowhere to go — and on a phone the software keyboard would be sitting exactly
 * where it needed to be. Top is the one anchor that works at every width, which
 * matters because the trigger is desktop-only today and need not always be.
 */
export default function SearchModal({ isOpen, onClose }: SearchModalProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const titleId = useId();

  // No skipOnPhone: landing in the field is the whole point of this dialog,
  // and unlike the sheets there is nothing underneath for a keyboard to cover.
  const initialFocus = useCallback(() => inputRef.current, []);
  const { dialogRef, panelRef, closing, portalTarget } = useSheetDialog({
    isOpen,
    initialFocus,
  });

  // A click that lands on the dialog itself is a click outside the panel: the
  // element is stretched over the viewport so that it can paint the scrim.
  const handleDialogClick = (event: React.MouseEvent<HTMLDialogElement>) => {
    if (event.target === event.currentTarget) {
      onClose();
    }
  };

  const handleDialogCancel = (event: React.SyntheticEvent<HTMLDialogElement>) => {
    // Always stop the UA from closing the dialog itself: `isOpen` is the source
    // of truth, and a dialog closed behind React's back could not be reopened.
    event.preventDefault();
    onClose();
  };

  if (!portalTarget) return null;

  // The dialog stays mounted while closed (the UA hides it) so that close() has
  // an element to run on, which is what restores focus to the trigger. What
  // does *not* stay mounted is the search itself: keeping it would leave the
  // last query sitting in the box for the next person to open this, and would
  // put a second idle combobox on every page in the app for the sake of a
  // component that costs nothing to build when it is wanted.
  return createPortal(
    <dialog
      ref={dialogRef}
      className={`${styles.dialog} ${closing ? styles.closing : ''}`}
      aria-modal="true"
      aria-labelledby={titleId}
      onClick={handleDialogClick}
      onCancel={handleDialogCancel}
    >
      <div
        ref={panelRef}
        tabIndex={-1}
        className={`${styles.panel} ${closing ? styles.closing : ''}`}
      >
        <div className={styles.header}>
          <h2 id={titleId} className={styles.title}>
            Find someone
          </h2>
          <button
            type="button"
            className={styles.closeButton}
            data-sound="soft"
            onClick={onClose}
            aria-label="Close"
          >
            ✕
          </button>
        </div>

        {(isOpen || closing) && <ProfileSearch ref={inputRef} onNavigate={onClose} />}
      </div>
    </dialog>,
    portalTarget,
  );
}
