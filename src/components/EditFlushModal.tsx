'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import styles from './EditFlushModal.module.css';
import { useSheetDialog } from '@/lib/useSheetDialog';
import { useCompactViewport } from '@/lib/useCompactViewport';
import EmojiDial from './EmojiDial';
import { violatesPostingRules, sanitizeText, isAllowedEmoji } from '@/lib/content-filter';
import {
  FLUSH_EMOJIS,
  FLUSH_EMOJI_LABELS as EMOJI_LABELS,
  DEFAULT_FLUSH_EMOJI,
  toFlushEmoji,
  type FlushEmoji,
} from '@/lib/flush-emoji';
import { usePreferences } from '@/lib/preferences-context';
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

/** Unwrap a thrown value without asserting `any` on it. */
function messageOf(err: unknown, fallback: string): string {
  return err instanceof Error && err.message ? err.message : fallback;
}

export default function EditFlushModal({ isOpen, flushData, onSave, onDelete, onClose }: EditFlushModalProps) {
  const [text, setText] = useState('');
  const [selectedEmoji, setSelectedEmoji] = useState<string>(DEFAULT_FLUSH_EMOJI);
  const { flushEmojis } = usePreferences();

  /**
   * The palette this sheet offers, plus whatever the flush already carries.
   *
   * The addition is the whole difference between editing and composing. A
   * hidden emoji is one somebody does not want offered to them, not one they
   * want erased from the flush they posted last week — and without this, opening
   * that flush to fix a typo would show a picker with nothing selected in it,
   * and saving would silently change the emoji to whatever the picker had
   * landed on instead. Kept in palette order rather than appended, so the odd
   * one out does not sit on the end of the dial away from its neighbours.
   */
  const editableEmojis: readonly FlushEmoji[] = (() => {
    const current = flushData?.emoji;
    if (!current || flushEmojis.some((emoji) => emoji === current)) return flushEmojis;
    const visible = new Set<string>(flushEmojis);
    return FLUSH_EMOJIS.filter((emoji) => visible.has(emoji) || emoji === current);
  })();
  // Dial on a phone, grid on a pointer — the same fork the composer makes, for
  // the same reason. See the note there.
  const compact = useCompactViewport();
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);

  const textInputRef = useRef<HTMLInputElement>(null);
  const deleteButtonRef = useRef<HTMLButtonElement>(null);
  const confirmDeleteRef = useRef<HTMLButtonElement>(null);
  const emojiRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const wasConfirmingRef = useRef(false);
  const flushDataRef = useRef(flushData);

  const baseId = useId();
  const titleId = `${baseId}-title`;
  const emojiLabelId = `${baseId}-emoji-label`;
  const deleteWarningId = `${baseId}-delete-warning`;
  // Was the literal "flush-text", which is the one id in this file that was not
  // derived from useId — so two of these mounted at once (the feed and a
  // permalink both render one) put duplicate ids in the document and the label
  // pointed at whichever came first.
  const fieldId = `${baseId}-text`;

  const isModalOpen = isOpen && flushData !== null;
  const flushUri = flushData?.uri ?? null;

  // The field holds words the reader has already written, so landing on it is
  // more useful here than in the composer — but it costs the same half-screen
  // of software keyboard, over the same emoji reel, so the phone still skips
  // it. See useSheetDialog.
  const initialFocus = useCallback(() => textInputRef.current, []);
  const { dialogRef, panelRef, closing, portalTarget } = useSheetDialog({
    isOpen: isModalOpen,
    initialFocus,
    skipOnPhone: true,
  });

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
    const next = (index + editableEmojis.length) % editableEmojis.length;
    setSelectedEmoji(editableEmojis[next]);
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
        moveEmojiFocus(editableEmojis.length - 1);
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
      className={`${styles.dialog} ${closing ? styles.closing : ''}`}
      aria-modal="true"
      aria-labelledby={titleId}
      onClick={handleDialogClick}
      onCancel={handleDialogCancel}
    >
      {/* tabindex="-1" so the hook can land focus here when it skips the text
          field; see useSheetDialog. */}
      <div
        ref={panelRef}
        tabIndex={-1}
        className={`${styles.sheet} ${closing ? styles.closing : ''}`}
      >
        <div className={styles.modalHeader}>
          <h2 id={titleId}>Edit your flush</h2>
          <button
            className={styles.closeButton}
            data-sound="soft"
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

        {/* Emoji first, then the words, and the labels are the composer's.

            This used to run the other way round — the field, then "Select
            Emoji" — which meant the two forms for the same object asked for its
            two parts in opposite orders and named them differently. Nothing was
            gained by it. The picker is also the bulkier control, so having it
            first is what lets the sheet be read top to bottom on a phone
            without the field and its counter splitting the header from the
            reel. */}
        <div className={styles.formGroup}>
          {/* A <label> with no htmlFor labels nothing; this is a span wired up
              with aria-labelledby instead. */}
          <span className={styles.groupLabel} id={emojiLabelId}>
            Pick an emoji for your flush
          </span>
          {compact ? (
            <div className={styles.emojiDial}>
              <EmojiDial
                emojis={editableEmojis}
                labels={EMOJI_LABELS}
                value={toFlushEmoji(selectedEmoji)}
                onChange={setSelectedEmoji}
                label="Pick an emoji for your flush"
                disabled={isSubmitting}
              />
            </div>
          ) : (
            <div className={styles.emojiGrid} role="radiogroup" aria-labelledby={emojiLabelId}>
              {editableEmojis.map((emoji, index) => {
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
          )}
        </div>

        <div className={styles.formGroup}>
          {/* Label and count on one row — see the note in the composer, which
              this sheet mirrors control for control. */}
          <div className={styles.fieldHead}>
            <label htmlFor={fieldId}>Customize your status</label>
            <span className={styles.charCount}>
              {text.length + IS_PREFIX.length}/{MAX_FLUSH_LENGTH}
            </span>
          </div>
          <div
            className={styles.inputWrapper}
            onMouseDown={(event) => {
              if (event.target !== event.currentTarget) return;
              event.preventDefault();
              textInputRef.current?.focus();
            }}
          >
            <span className={styles.inputPrefix}>{IS_PREFIX.trim()}</span>
            <input
              id={fieldId}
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
        </div>

        {/* Two buttons, side by side, at every width.

            There were three, and Cancel was the one that had to go: this sheet
            already has three ways out that cost nothing to build — the close
            button in its header, Escape, and a tap on the scrim — so the row
            was spending a third of itself on the one action the reader can
            take by doing almost anything. What is left is the two things only
            this row can do. */}
        <div className={styles.modalActions}>
          {!showDeleteConfirm ? (
            <>
              <button
                ref={deleteButtonRef}
                onClick={() => setShowDeleteConfirm(true)}
                disabled={isSubmitting}
                className={styles.deleteButton}
              >
                Delete
              </button>
              <button
                onClick={handleSave}
                disabled={isSubmitting}
                className={styles.saveButton}
              >
                {isSubmitting ? 'Saving…' : 'Save'}
              </button>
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
