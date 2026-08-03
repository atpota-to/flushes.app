'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import styles from './ComposeFlushModal.module.css';
import { useBodyScrollLock } from '@/lib/useBodyScrollLock';
import {
  FLUSH_EMOJIS as EMOJIS,
  DEFAULT_FLUSH_EMOJI,
  type FlushEmoji,
} from '@/lib/flush-emoji';

/** Longest flush text we accept, counting the "is " prefix. */
export const MAX_FLUSH_LENGTH = 59;

interface ComposeFlushModalProps {
  isOpen: boolean;
  onClose: () => void;
  /** Writes the flush. Rejecting shows its message in the dialog. */
  onPost: (text: string, emoji: FlushEmoji) => Promise<void>;
  /**
   * Checked on submit. Returning a string blocks the post and shows it — the
   * rate limit lives on the page because it is derived from the feed the page
   * holds, not from anything in here.
   */
  checkBeforePost?: (text: string) => string | null;
}

/** Unwrap a thrown value without asserting `any` on it. */
function messageOf(err: unknown, fallback: string): string {
  return err instanceof Error && err.message ? err.message : fallback;
}

/**
 * The composer, as a dialog.
 *
 * It used to be a card sitting above the feed. That meant the page's height
 * changed with the composer's state — every validation message, and the whole
 * card appearing once a session restored, pushed the feed down under the
 * reader's thumb. In the top layer it cannot move anything behind it.
 *
 * `showModal()` rather than a positioned <div>: it traps Tab, makes the rest of
 * the page inert, fires `cancel` on Escape and returns focus on close, none of
 * which a hand-rolled overlay gets for free.
 */
export default function ComposeFlushModal({
  isOpen,
  onClose,
  onPost,
  checkBeforePost,
}: ComposeFlushModalProps) {
  // Stored with the "is " prefix, the way the record is written; the field
  // shows and edits only the part after it.
  const [text, setText] = useState('is ');
  const [selectedEmoji, setSelectedEmoji] = useState<FlushEmoji>(DEFAULT_FLUSH_EMOJI);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // <body> does not exist during SSR, so the portal target is taken after mount.
  const [portalTarget, setPortalTarget] = useState<HTMLElement | null>(null);

  const dialogRef = useRef<HTMLDialogElement>(null);
  const textInputRef = useRef<HTMLInputElement>(null);
  const emojiRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const openerRef = useRef<HTMLElement | null>(null);

  const baseId = useId();
  const titleId = `${baseId}-title`;
  const emojiLabelId = `${baseId}-emoji-label`;
  const fieldId = `${baseId}-text`;

  useEffect(() => {
    setPortalTarget(document.body);
  }, []);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (isOpen) {
      if (!dialog.open) {
        openerRef.current =
          document.activeElement instanceof HTMLElement ? document.activeElement : null;
        dialog.showModal();
        // Land on the text field. The dialog focusing steps would otherwise
        // pick the close button, and the first thing anyone wants to do here is
        // type — the emoji already has a sensible default.
        textInputRef.current?.focus();
      }
      return;
    }

    if (dialog.open) {
      dialog.close();
      // close() restores focus only while the opener is still in the document.
      const opener = openerRef.current;
      if (opener && opener.isConnected && document.activeElement !== opener) {
        opener.focus();
      }
      openerRef.current = null;
    }
    // portalTarget: the <dialog> does not exist until it is set, so on the
    // render where isOpen first becomes true there may be nothing to open yet.
  }, [isOpen, portalTarget]);

  useBodyScrollLock(isOpen);

  // Start clean each time it opens rather than on close, so nothing is wiped
  // while the closing transition is still running.
  useEffect(() => {
    if (!isOpen) return;
    setText('is ');
    setSelectedEmoji(DEFAULT_FLUSH_EMOJI);
    setError(null);
    setIsSubmitting(false);
  }, [isOpen]);

  /**
   * Roving tabindex: only the checked radio is tabbable and the arrows move
   * between them. The grid is auto-fill, so JS cannot know the row length
   * without measuring; Up/Down therefore step by one like Left/Right, which is
   * the documented fallback for a wrapping radio group.
   */
  const moveEmojiFocus = (index: number) => {
    const next = (index + EMOJIS.length) % EMOJIS.length;
    setSelectedEmoji(EMOJIS[next]);
    emojiRefs.current[next]?.focus();
  };

  const handleEmojiKeyDown = (
    event: React.KeyboardEvent<HTMLButtonElement>,
    index: number,
  ) => {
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
        moveEmojiFocus(EMOJIS.length - 1);
        break;
      default:
        break;
    }
  };

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);

    if (text.length > MAX_FLUSH_LENGTH) {
      setError(
        `That flush runs long. The limit is ${MAX_FLUSH_LENGTH} characters, counting the "is".`,
      );
      return;
    }

    const blocked = checkBeforePost?.(text);
    if (blocked) {
      setError(blocked);
      return;
    }

    setIsSubmitting(true);
    try {
      await onPost(text, selectedEmoji);
      onClose();
    } catch (err) {
      setError(messageOf(err, 'Could not post that flush.'));
    } finally {
      setIsSubmitting(false);
    }
  };

  if (!portalTarget) return null;

  return createPortal(
    <dialog
      ref={dialogRef}
      className={styles.dialog}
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
      <div className={styles.sheet}>
        <div className={styles.header}>
          <h2 id={titleId} className={styles.title}>
            Post a flush
          </h2>
          <button
            type="button"
            className={styles.closeButton}
            onClick={onClose}
            aria-label="Close"
          >
            <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" aria-hidden="true">
              <line x1="18" y1="6" x2="6" y2="18" />
              <line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </div>

        <div role="alert">
          {error && <div className={styles.error}>{error}</div>}
        </div>

        <form onSubmit={handleSubmit} className={styles.form}>
          <div className={styles.formGroup}>
            {/* A <label> with no htmlFor labels nothing; this is a span wired
                up with aria-labelledby instead. */}
            <span className={styles.groupLabel} id={emojiLabelId}>
              Pick an emoji for your flush
            </span>
            <div
              className={styles.emojiGrid}
              role="radiogroup"
              aria-labelledby={emojiLabelId}
            >
              {EMOJIS.map((emoji, index) => {
                const isSelected = emoji === selectedEmoji;
                return (
                  <button
                    key={emoji}
                    ref={(el) => {
                      emojiRefs.current[index] = el;
                    }}
                    type="button"
                    role="radio"
                    aria-checked={isSelected}
                    tabIndex={isSelected ? 0 : -1}
                    className={`${styles.emojiButton} ${isSelected ? styles.selectedEmoji : ''}`}
                    onClick={() => setSelectedEmoji(emoji)}
                    onKeyDown={(event) => handleEmojiKeyDown(event, index)}
                    disabled={isSubmitting}
                    aria-label={emoji}
                  >
                    {emoji}
                  </button>
                );
              })}
            </div>
          </div>

          <div className={styles.formGroup}>
            <label htmlFor={fieldId}>Add a few words to your flush (optional)</label>
            <div className={styles.inputWrapper}>
              <span className={styles.inputPrefix}>is </span>
              <input
                ref={textInputRef}
                type="text"
                id={fieldId}
                value={text.startsWith('is ') ? text.substring(3) : text}
                onChange={(event) => setText(`is ${event.target.value}`)}
                placeholder="flushing"
                maxLength={56} /* 59 - 3 for "is " */
                className={styles.inputWithPrefix}
                disabled={isSubmitting}
              />
            </div>
            <div className={styles.charCount}>
              {text.length}/{MAX_FLUSH_LENGTH}
            </div>
          </div>

          <button
            type="submit"
            className={styles.submitButton}
            disabled={isSubmitting || text.length > MAX_FLUSH_LENGTH}
          >
            {isSubmitting ? 'Flushing…' : 'Post flush'}
          </button>
        </form>
      </div>
    </dialog>,
    portalTarget,
  );
}
