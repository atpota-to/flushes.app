'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import styles from './EditFlushModal.module.css';
import { violatesPostingRules, sanitizeText, isAllowedEmoji } from '@/lib/content-filter';
import { FLUSH_EMOJIS as APPROVED_EMOJIS, DEFAULT_FLUSH_EMOJI } from '@/lib/flush-emoji';
import { MAX_FLUSH_LENGTH } from './ComposeFlushModal';

/**
 * The two words every flush starts with, and the reason this file's limits are
 * three characters short of the composer's: the composer keeps the prefix in
 * its own text state, and this one adds it back on save. One stated limit, two
 * places that have to subtract differently to honour it.
 */
const IS_PREFIX = 'is ';

interface EditFlushModalProps {
  isOpen: boolean;
  flushData: {
    uri: string;
    text: string;
    emoji: string;
    created_at: string;
  } | null;
  onSave: (text: string, emoji: string) => Promise<void>;
  onDelete: () => Promise<void>;
  onClose: () => void;
}

/**
 * Spoken names for the flush emoji set. Without these each radio's accessible
 * name is the bare glyph, so a screen reader announces 30 buttons that differ
 * only by whatever its own emoji dictionary happens to say — several of these
 * ("2️⃣", "🟤") read as a number or a colour with no hint of what picking them
 * means here.
 */
const EMOJI_LABELS: Record<string, string> = {
  '🚽': 'Toilet',
  '🧻': 'Toilet paper',
  '💩': 'Poo',
  '💨': 'Gust of wind',
  '🚾': 'Water closet sign',
  '🧼': 'Soap',
  '🪠': 'Plunger',
  '🚻': 'Restroom sign',
  '🩸': 'Drop of blood',
  '💧': 'Droplet',
  '💦': 'Splashing droplets',
  '😌': 'Relieved face',
  '😣': 'Persevering face',
  '🤢': 'Nauseated face',
  '🤮': 'Face vomiting',
  '🥴': 'Woozy face',
  '😮‍💨': 'Face exhaling',
  '😳': 'Flushed face',
  '😵': 'Knocked out face',
  '🌾': 'Sheaf of rice',
  '🍦': 'Soft serve ice cream',
  '📱': 'Mobile phone',
  '📖': 'Open book',
  '💭': 'Thought bubble',
  '1️⃣': 'Number one',
  '2️⃣': 'Number two',
  '🟡': 'Yellow circle',
  '🟤': 'Brown circle',
  '🏳️‍⚧️': 'Transgender flag',
  '⚧️': 'Transgender symbol',
};

/** Unwrap a thrown value without asserting `any` on it. */
function messageOf(err: unknown, fallback: string): string {
  return err instanceof Error && err.message ? err.message : fallback;
}

export default function EditFlushModal({ isOpen, flushData, onSave, onDelete, onClose }: EditFlushModalProps) {
  const [text, setText] = useState('');
  const [selectedEmoji, setSelectedEmoji] = useState<string>(DEFAULT_FLUSH_EMOJI);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  // The dialog is portalled into <body>, which does not exist during SSR, so
  // the target is picked up after mount.
  const [portalTarget, setPortalTarget] = useState<HTMLElement | null>(null);

  const dialogRef = useRef<HTMLDialogElement>(null);
  const textInputRef = useRef<HTMLInputElement>(null);
  const deleteButtonRef = useRef<HTMLButtonElement>(null);
  const confirmDeleteRef = useRef<HTMLButtonElement>(null);
  const emojiRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const openerRef = useRef<HTMLElement | null>(null);
  const wasConfirmingRef = useRef(false);
  const flushDataRef = useRef(flushData);

  const baseId = useId();
  const titleId = `${baseId}-title`;
  const emojiLabelId = `${baseId}-emoji-label`;
  const deleteWarningId = `${baseId}-delete-warning`;

  const isModalOpen = isOpen && flushData !== null;
  const flushUri = flushData?.uri ?? null;

  useEffect(() => {
    setPortalTarget(document.body);
  }, []);

  // Declared before the reset effect so the reset always reads the current
  // props even though it does not depend on them.
  useEffect(() => {
    flushDataRef.current = flushData;
  });

  // Load the form from whichever flush is being edited. Keyed off the URI
  // rather than the flushData object: both call sites build a fresh object
  // literal on every parent render, so an identity-keyed effect re-ran on any
  // unrelated re-render and wiped what the user had typed — along with any
  // error message and the delete confirmation they were part-way through.
  useEffect(() => {
    const data = flushDataRef.current;
    if (!data) return;

    // Remove "is " prefix if it exists in the stored text
    let displayText = data.text || '';
    if (displayText.toLowerCase().startsWith('is ')) {
      displayText = displayText.substring(3);
    }
    setText(displayText);
    setSelectedEmoji(data.emoji || DEFAULT_FLUSH_EMOJI);
    setError(null);
    setShowDeleteConfirm(false);
  }, [flushUri]);

  // showModal() is what makes this a dialog: it puts the element in the top
  // layer, traps Tab inside it, makes the rest of the page inert and fires
  // `cancel` on Escape. The previous plain <div> backdrop did none of that —
  // focus stayed in the feed behind it.
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (isModalOpen) {
      if (!dialog.open) {
        openerRef.current =
          document.activeElement instanceof HTMLElement ? document.activeElement : null;
        dialog.showModal();
        // Land on the field being edited rather than on the close button,
        // which is where the dialog focusing steps would otherwise put us.
        textInputRef.current?.focus();
      }
      return;
    }

    if (dialog.open) {
      dialog.close();
      // close() returns focus to whatever was focused when showModal() ran,
      // but only while that element is still in the document — a save or a
      // delete re-renders the feed the trigger lives in. Re-aim at the
      // remembered trigger if the browser could not.
      const opener = openerRef.current;
      if (opener && opener.isConnected && document.activeElement !== opener) {
        opener.focus();
      }
      openerRef.current = null;
    }
    // portalTarget is a dependency because the <dialog> does not exist until it
    // is set: on the render where isModalOpen first becomes true there may be
    // no element to call showModal() on yet, and without this the effect would
    // not run again once there is.
  }, [isModalOpen, portalTarget]);

  // A modal dialog does not stop the page behind it from scrolling.
  useEffect(() => {
    if (!isModalOpen) return;

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previousOverflow;
    };
  }, [isModalOpen]);

  // The confirmation replaces the buttons the click came from, so without this
  // focus would drop to the body and the warning would go unannounced.
  useEffect(() => {
    if (!isModalOpen) {
      wasConfirmingRef.current = showDeleteConfirm;
      return;
    }

    if (showDeleteConfirm) {
      confirmDeleteRef.current?.focus();
    } else if (wasConfirmingRef.current) {
      deleteButtonRef.current?.focus();
    }
    wasConfirmingRef.current = showDeleteConfirm;
  }, [showDeleteConfirm, isModalOpen]);

  const handleSave = async () => {
    setError(null);

    // Validate text. The strict write-path check, matching the composer: an
    // edit is a person looking at their own words, so profanity the feed would
    // merely mask is worth naming here.
    if (violatesPostingRules(text)) {
      setError('Uh oh, looks like you have a potty mouth. Try again with cleaner language please...');
      return;
    }

    // The same limit the composer enforces, stated the same way. `text` here
    // is the body without the "is " the composer keeps in its own state, so
    // the prefix comes off the constant rather than out of a second number.
    if (text.length > MAX_FLUSH_LENGTH - IS_PREFIX.length) {
      setError(
        `That flush runs long. The limit is ${MAX_FLUSH_LENGTH} characters, counting the "is".`,
      );
      return;
    }

    // Validate emoji
    if (!isAllowedEmoji(selectedEmoji)) {
      setError('Pick one of the emoji above.');
      return;
    }

    setIsSubmitting(true);
    try {
      // Add "is " prefix when saving
      const fullText = text.trim() ? `is ${text.trim()}` : 'is flushing';
      await onSave(sanitizeText(fullText), selectedEmoji);
      onClose();
    } catch (err) {
      console.error('Error updating flush:', err);
      setError(messageOf(err, 'Could not save that edit. Try again.'));
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDelete = async () => {
    setIsSubmitting(true);
    setError(null);
    try {
      await onDelete();
      onClose();
    } catch (err) {
      console.error('Error deleting flush:', err);
      setError(messageOf(err, 'Could not delete that flush. Try again.'));
    } finally {
      setIsSubmitting(false);
      setShowDeleteConfirm(false);
    }
  };

  const handleClose = () => {
    if (isSubmitting) return;
    onClose();
  };

  // A click that lands on the dialog itself is a click outside the card: the
  // element is stretched over the viewport so that it can paint the scrim.
  const handleDialogClick = (event: React.MouseEvent<HTMLDialogElement>) => {
    if (event.target === event.currentTarget) {
      handleClose();
    }
  };

  const handleDialogCancel = (event: React.SyntheticEvent<HTMLDialogElement>) => {
    // Always stop the UA from closing the dialog itself: `isOpen` is the source
    // of truth, and a dialog closed behind React's back could not be reopened.
    event.preventDefault();
    if (isSubmitting) return;
    if (showDeleteConfirm) {
      // Escape backs out of the destructive step before it closes the editor.
      setShowDeleteConfirm(false);
      return;
    }
    onClose();
  };

  // Roving tabindex: only the checked radio is tabbable and the arrows move
  // between them, as a radio group is expected to behave. The grid is
  // auto-fill, so the row length is not knowable without measuring; Up/Down
  // therefore step by one like Left/Right.
  const moveEmojiFocus = (index: number) => {
    const next = (index + APPROVED_EMOJIS.length) % APPROVED_EMOJIS.length;
    setSelectedEmoji(APPROVED_EMOJIS[next]);
    emojiRefs.current[next]?.focus();
  };

  const handleEmojiKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>, index: number) => {
    switch (event.key) {
      case 'ArrowRight':
      case 'ArrowDown':
        event.preventDefault();
        moveEmojiFocus(index + 1);
        break;
      case 'ArrowLeft':
      case 'ArrowUp':
        event.preventDefault();
        moveEmojiFocus(index - 1);
        break;
      case 'Home':
        event.preventDefault();
        moveEmojiFocus(0);
        break;
      case 'End':
        event.preventDefault();
        moveEmojiFocus(APPROVED_EMOJIS.length - 1);
        break;
      default:
        break;
    }
  };

  if (!portalTarget) return null;

  // The dialog stays mounted while closed (the UA hides it) so that close()
  // has an element to run on, which is what restores focus to the trigger.
  return createPortal(
    <dialog
      ref={dialogRef}
      className={styles.dialog}
      aria-modal="true"
      aria-labelledby={titleId}
      onClick={handleDialogClick}
      onCancel={handleDialogCancel}
    >
      <div className={styles.modalContent}>
        <div className={styles.modalHeader}>
          <h2 id={titleId}>Edit Your Flush</h2>
          <button
            className={styles.closeButton}
            onClick={handleClose}
            disabled={isSubmitting}
            aria-label="Close"
          >
            ✕
          </button>
        </div>

        {/* Rendered unconditionally: a live region created in the same commit
            as its first message is usually not announced. */}
        <div role="alert">
          {error && <div className={styles.error}>{error}</div>}
        </div>

        <div className={styles.formGroup}>
          <label htmlFor="flush-text">What&rsquo;s your status? (optional)</label>
          <div className={styles.inputWrapper}>
            <span className={styles.inputPrefix}>{IS_PREFIX}</span>
            <input
              id="flush-text"
              ref={textInputRef}
              type="text"
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder="flushing"
              maxLength={MAX_FLUSH_LENGTH - IS_PREFIX.length}
              disabled={isSubmitting}
              className={styles.inputWithPrefix}
            />
          </div>
          <div className={styles.charCount}>
            {text.length + IS_PREFIX.length}/{MAX_FLUSH_LENGTH}
          </div>
        </div>

        <div className={styles.formGroup}>
          {/* A <label> with no htmlFor labels nothing; this is a span wired up
              with aria-labelledby instead. */}
          <span className={styles.groupLabel} id={emojiLabelId}>Select Emoji</span>
          <div className={styles.emojiGrid} role="radiogroup" aria-labelledby={emojiLabelId}>
            {APPROVED_EMOJIS.map((emoji, index) => {
              const isSelected = selectedEmoji === emoji;
              return (
                <button
                  key={emoji}
                  ref={(el) => {
                    emojiRefs.current[index] = el;
                  }}
                  type="button"
                  role="radio"
                  aria-checked={isSelected}
                  aria-label={EMOJI_LABELS[emoji] ?? emoji}
                  tabIndex={isSelected ? 0 : -1}
                  onClick={() => setSelectedEmoji(emoji)}
                  onKeyDown={(event) => handleEmojiKeyDown(event, index)}
                  className={`${styles.emojiButton} ${isSelected ? styles.selected : ''}`}
                  disabled={isSubmitting}
                >
                  <span aria-hidden="true">{emoji}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className={styles.modalActions}>
          {!showDeleteConfirm ? (
            <>
              <button
                ref={deleteButtonRef}
                onClick={() => setShowDeleteConfirm(true)}
                disabled={isSubmitting}
                className={styles.deleteButton}
              >
                Delete Flush
              </button>
              <div className={styles.rightActions}>
                <button
                  onClick={handleClose}
                  disabled={isSubmitting}
                  className={styles.cancelButton}
                >
                  Cancel
                </button>
                <button
                  onClick={handleSave}
                  disabled={isSubmitting}
                  className={styles.saveButton}
                >
                  {isSubmitting ? 'Saving...' : 'Save Changes'}
                </button>
              </div>
            </>
          ) : (
            <div className={styles.deleteConfirmation}>
              <p id={deleteWarningId}>Are you sure you want to delete this flush? This cannot be undone.</p>
              <div className={styles.confirmButtons}>
                <button
                  onClick={() => setShowDeleteConfirm(false)}
                  disabled={isSubmitting}
                  className={styles.cancelButton}
                >
                  Cancel
                </button>
                <button
                  ref={confirmDeleteRef}
                  onClick={handleDelete}
                  disabled={isSubmitting}
                  className={styles.confirmDeleteButton}
                  aria-describedby={deleteWarningId}
                >
                  {isSubmitting ? 'Deleting...' : 'Yes, Delete'}
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </dialog>,
    portalTarget,
  );
}
