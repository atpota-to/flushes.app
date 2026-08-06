'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import styles from './ComposeFlushModal.module.css';
import HoldToFlush from './HoldToFlush';
import { useCascade } from '@/lib/cascade-context';
import { useSheetDialog } from '@/lib/useSheetDialog';
import { useCompactViewport } from '@/lib/useCompactViewport';
import EmojiDial from './EmojiDial';
import {
  FLUSH_EMOJI_LABELS,
  DEFAULT_FLUSH_EMOJI,
  randomFlushEmoji,
  toFlushEmoji,
  type FlushEmoji,
} from '@/lib/flush-emoji';
import { usePreferences } from '@/lib/preferences-context';
import { useAuth } from '@/lib/auth-context';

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
  const { cascade } = useCascade();
  // The palette as this person has it: `flushEmojis` is FLUSH_EMOJIS with
  // anything switched off in /settings removed, and never empty. Both pickers
  // below render from it, so hiding an emoji hides it on a phone and a laptop
  // alike.
  const { preferences, flushEmojis: EMOJIS } = usePreferences();
  // Whose account this lands in. A flush is written into your own repository
  // and is public the moment it does, and this browser can hold sessions for
  // more than one account — /login remembers them and switches between them —
  // so the sheet says which one it is about to post as rather than leaving it
  // to be inferred from the nav bar behind the scrim.
  const { handle } = useAuth();
  // Stored with the "is " prefix, the way the record is written; the field
  // shows and edits only the part after it.
  const [text, setText] = useState('is ');
  // A placeholder rather than the choice: the sheet stays mounted for the life
  // of the page, so this is only what the picker holds while it is closed.
  // Opening it is what draws a starting emoji, in the effect below — an
  // initialiser here would draw once a page rather than once a flush, and would
  // draw during the server render as well, which the client has no way to match.
  const [selectedEmoji, setSelectedEmoji] = useState<FlushEmoji>(DEFAULT_FLUSH_EMOJI);
  // The picker is a dial on a phone and a grid on anything with a pointer. Both
  // this and `portalTarget` settle in effects on the same mount, and React
  // batches the pair, so the first render that puts anything on screen already
  // knows which one it is drawing — there is no frame of grid on a phone.
  const compact = useCompactViewport();
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const textInputRef = useRef<HTMLInputElement>(null);
  const emojiRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const baseId = useId();
  const titleId = `${baseId}-title`;
  const bylineId = `${baseId}-byline`;
  const emojiLabelId = `${baseId}-emoji-label`;
  const fieldId = `${baseId}-text`;

  // On a laptop this lands on the field, because the emoji already has a
  // sensible default and the next thing anyone does is type. On a phone the
  // hook skips it: see `skipOnPhone`, and note that the emoji reel — the thing
  // the keyboard would cover — is the first control in this sheet.
  const initialFocus = useCallback(() => textInputRef.current, []);
  const { dialogRef, panelRef, closing, portalTarget } = useSheetDialog({
    isOpen,
    initialFocus,
    skipOnPhone: true,
  });

  // Start clean each time it opens rather than on close, so nothing is wiped
  // while the closing transition is still running.
  useEffect(() => {
    if (!isOpen) return;
    setText('is ');
    // Drawn per open rather than per mount, so two flushes in one session start
    // in two places on the dial — unless the randomised start has been turned
    // off, in which case this opens where it always used to. Either way the
    // draw is from the visible palette, so a switched-off emoji is never the
    // one waiting under the lens.
    setSelectedEmoji(
      preferences.randomizeFlushEmoji
        ? randomFlushEmoji(EMOJIS)
        : // The fixed start is 🚽 unless 🚽 is one of the ones switched off.
          // A `value` outside the rendered set is not a cosmetic mismatch: the
          // dial resolves it with `indexOf` and would decline to move, and the
          // grid is a radio group where the checked radio is the only tabbable
          // one, so nothing in it could be reached by keyboard.
          (EMOJIS.find((emoji) => emoji === DEFAULT_FLUSH_EMOJI) ?? EMOJIS[0]),
    );
    setError(null);
    setIsSubmitting(false);
    // `EMOJIS` and the flag are read at the moment of opening, deliberately not
    // watched: re-running this because a setting changed in another tab would
    // wipe a half-typed flush.
    // eslint-disable-next-line react-hooks/exhaustive-deps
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

  /**
   * Post the flush.
   *
   * Split out from the form's submit handler so the hold button can call it
   * without a synthetic event to preventDefault on. Two callers: the form
   * (Enter in the text field, which is the convention this app should not
   * break for a keyboard) and HoldToFlush, once the level reaches the top.
   */
  const submitFlush = async () => {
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
      // After the close, not before it, and after the write rather than at the
      // end of the hold. The sheet drops away and the water comes down behind
      // it; firing on the hold instead would celebrate a post that can still
      // fail, and the error would arrive underneath a cascade saying it had
      // worked. The hold's own bubbles and sound already answer the gesture
      // immediately, so nothing is waiting on the round trip that needs to.
      cascade();
    } catch (err) {
      setError(messageOf(err, 'Could not post that flush.'));
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    void submitFlush();
  };

  if (!portalTarget) return null;

  return createPortal(
    <dialog
      ref={dialogRef}
      className={`${styles.dialog} ${closing ? styles.closing : ''}`}
      aria-labelledby={titleId}
      // The account reaches a screen reader as the dialog's description, so
      // opening it announces "Post a flush, as @handle" rather than burying the
      // one bit of context that is not obvious in the body of the sheet.
      aria-describedby={handle ? bylineId : undefined}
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
      {/* tabindex="-1" so the hook can land focus here when it skips the text
          field; see useSheetDialog. */}
      <div
        ref={panelRef}
        tabIndex={-1}
        className={`${styles.sheet} ${closing ? styles.closing : ''}`}
      >
        <div className={styles.header}>
          <div className={styles.headerText}>
            <h2 id={titleId} className={styles.title}>
              Post a flush
            </h2>
            {/* Nothing at all until the handle resolves, and nothing for a DID
                whose handle will not resolve: a line that says "as @…" and then
                changes under you is worse than a header that never had one, and
                the sheet's own layout does not depend on it being there. */}
            {handle && (
              <p id={bylineId} className={styles.byline}>
                as @{handle}
              </p>
            )}
          </div>
          <button
            type="button"
            className={styles.closeButton}
            data-sound="soft"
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
            {/* Two controls for one choice, forked on the input device rather
                than on the width for its own sake. A thumb gets the dial: on a
                phone the grid is thirty 44px targets stacked five rows deep,
                which is most of the sheet and all of the reason the text field
                ends up under the keyboard. A pointer keeps the grid, because
                nothing a dial does beats clicking the emoji you wanted. */}
            {compact ? (
              <div className={styles.emojiDial}>
                <EmojiDial
                  emojis={EMOJIS}
                  labels={FLUSH_EMOJI_LABELS}
                  value={selectedEmoji}
                  onChange={(emoji) => setSelectedEmoji(toFlushEmoji(emoji))}
                  label="Pick an emoji for your flush"
                  disabled={isSubmitting}
                />
              </div>
            ) : (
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
                      aria-label={FLUSH_EMOJI_LABELS[emoji] ?? emoji}
                    >
                      {emoji}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <div className={styles.formGroup}>
            {/* The count sits with the label rather than under the field. Below
                it, the last thing between the input and the submit button was a
                number, which is the one position where it reads as being about
                the button. */}
            <div className={styles.fieldHead}>
              <label htmlFor={fieldId}>Customize your status</label>
              <span className={styles.charCount}>
                {text.length}/{MAX_FLUSH_LENGTH}
              </span>
            </div>
            <div
              className={styles.inputWrapper}
              // The prefix is pointer-events: none, so a tap on it lands on this
              // wrapper. Without this, the left third of a text field does
              // nothing when you tap it.
              onMouseDown={(event) => {
                if (event.target !== event.currentTarget) return;
                event.preventDefault();
                textInputRef.current?.focus();
              }}
            >
              <span className={styles.inputPrefix}>is</span>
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
          </div>

          {/* Held rather than tapped. A flush is a record written into your
              own repository and public the moment it lands, so the button the
              app is named after is the one place a deliberate press earns its
              keep — and the level rising behind the label is a progress
              indicator only this app could have.

              type="button": the hold fires onComplete itself, so a submit
              button would also post on Enter anywhere in the form and skip the
              gesture entirely. The form's onSubmit is still what runs. */}
          <HoldToFlush
            className={styles.submitButton}
            busy={isSubmitting}
            disabled={text.length > MAX_FLUSH_LENGTH}
            onComplete={() => {
              void submitFlush();
            }}
          >
            Hold to flush
          </HoldToFlush>
        </form>
      </div>
    </dialog>,
    portalTarget,
  );
}
