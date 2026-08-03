'use client';

import { useEffect, useId, useRef, useState } from 'react';
import Link from 'next/link';
// From the leaf module, not from '@/lib/api-client', which re-exports it: that
// module imports the AT Protocol SDK at its top, and this component is rendered
// by the home page, so importing the constant from there put ~130 kB of SDK in
// the feed's initial bundle. It is the same constant either way.
import { SCOPE_UPGRADE_REQUIRED } from '@/lib/scope-error';
import { REACTION_EMOJIS, isAllowedReactionEmoji } from '@/lib/reaction-emoji';
import type { ReactionEmoji } from '@/lib/reaction-emoji';
import type { InteractionCounts, StrongRef } from '@/lib/types/interactions';
import { Skeleton } from './Skeleton';
import styles from './ReactionBar.module.css';

interface ReactionBarProps {
  subject: StrongRef;
  counts: InteractionCounts | null;
  myReactionUri: string | null;
  myEmoji: string | null;
  onReact: (emoji: ReactionEmoji) => void | Promise<void>;
  onUnreact: () => void | Promise<void>;
  signedIn: boolean;
  compact?: boolean;
  disabled?: boolean;
  error?: string | null;
}

/**
 * Spoken names for the eight reactions.
 *
 * Same reason `EditFlushModal` carries one of these: a button whose only content
 * is a glyph has the glyph as its accessible name, so a screen reader announces
 * eight buttons using whatever its own emoji dictionary happens to say — "pile
 * of poo", "hundred points symbol", or in a few cases nothing at all. The
 * `Record<ReactionEmoji, string>` annotation is the point of the type: adding a
 * ninth emoji to `REACTION_EMOJIS` fails the build here until it has been given
 * a name, rather than shipping one unlabelled button.
 */
const REACTION_EMOJI_LABELS: Record<ReactionEmoji, string> = {
  '🚽': 'Toilet',
  '🧻': 'Toilet paper',
  '💩': 'Poo',
  '💨': 'Gust of wind',
  '😌': 'Relieved face',
  '🤢': 'Nauseated face',
  '🎉': 'Party popper',
  '💯': 'Hundred points',
};

/**
 * The viewer's own reaction, held over the index's shoulder.
 *
 * `counts` comes from Constellation, which lags the write to the PDS by
 * seconds. For those seconds the honest server answer is a number that does not
 * include a reaction the user just made and can see themselves having made, and
 * the parent's optimistic `myReactionUri` and the fetched `counts` disagree.
 * Rendering the server number alone means the total sits still on tap and then
 * jumps a moment later; rendering server + 1 unconditionally double-counts once
 * the index catches up.
 *
 * So the delta is recorded against the total that was true when the user acted,
 * and applied only while the index still reports that same total (or less, for
 * a removal). The moment Constellation moves past it, the index has absorbed
 * the change and the delta stops applying.
 */
interface PendingChange {
  /** +1 for a reaction just made, -1 for one just removed. */
  direction: 1 | -1;
  /** Which emoji moved, so the per-emoji tally moves with the total. */
  emoji: ReactionEmoji | null;
  /** `counts.reactions` at the moment the user acted. */
  totalBase: number;
}

/** Anything off the wire can be absent, negative or NaN; a count cannot. */
function safeCount(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
}

/**
 * Pinned to en-US, as every other formatted number in this app is: the string
 * is produced once during SSR and again while hydrating, and a host-locale
 * `toLocaleString()` groups digits differently between the two, which React
 * reports as a mismatch and recovers from by throwing the markup away.
 */
function formatCount(count: number): string {
  return count.toLocaleString('en-US');
}

function reactionPhrase(count: number): string {
  return `${formatCount(count)} ${count === 1 ? 'reaction' : 'reactions'}`;
}

/**
 * One tap on someone else's flush.
 *
 * Two shapes of the same state: `compact` is one button carrying the leading
 * emoji and the total, which is what a feed row can afford, and it opens a
 * popover holding the eight; full mode lays all eight out with their counts for
 * the permalink page, where the reactions are the point of the section rather
 * than an ornament on a row.
 */
export default function ReactionBar({
  subject,
  counts,
  myReactionUri,
  myEmoji,
  onReact,
  onUnreact,
  signedIn,
  compact = false,
  disabled = false,
  error = null,
}: ReactionBarProps) {
  const popoverId = useId();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [change, setChange] = useState<PendingChange | null>(null);

  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);

  const mine = myReactionUri !== null && myReactionUri !== '';
  // `.find` rather than a cast: `isAllowedReactionEmoji` returns a boolean and
  // narrows nothing, and this is a value we hand back to `onReact`, which is
  // typed to the eight.
  const mineEmoji: ReactionEmoji | null = REACTION_EMOJIS.find((e) => e === myEmoji) ?? null;

  const serverTotal = safeCount(counts?.reactions);

  // Per-emoji tallies are filtered, not trusted. `byEmoji` is assembled from
  // records in other people's repos, where the emoji field is whatever that
  // author's client wrote; the reactions route drops anything outside the set,
  // and so does this, because an unfiltered glyph would be rendered here.
  const emojiCounts = new Map<string, number>();
  for (const entry of counts?.byEmoji ?? []) {
    if (entry && typeof entry.emoji === 'string' && isAllowedReactionEmoji(entry.emoji)) {
      emojiCounts.set(entry.emoji, safeCount(entry.count));
    }
  }

  // Adjusting state during render rather than in an effect: an effect would
  // paint one frame of the old total first, which is the flicker this whole
  // block exists to avoid.
  const [seen, setSeen] = useState<{ uri: string; mine: boolean; emoji: ReactionEmoji | null }>(
    () => ({ uri: subject.uri, mine, emoji: mineEmoji }),
  );
  if (seen.uri !== subject.uri || seen.mine !== mine) {
    setSeen({ uri: subject.uri, mine, emoji: mineEmoji });
    if (seen.uri !== subject.uri) {
      // A different flush in the same component instance — a feed that keys its
      // rows by index, or reuses one row while paging. Carrying the previous
      // flush's pending delta or an open popover onto it would attribute one
      // person's reaction to a stranger's flush.
      setChange(null);
      setOpen(false);
    } else if (mine) {
      setChange({ direction: 1, emoji: mineEmoji, totalBase: serverTotal });
    } else {
      // On removal the parent has already cleared `myEmoji`, so the emoji whose
      // tally moves is the one we were holding a moment ago.
      setChange({ direction: -1, emoji: seen.emoji, totalBase: serverTotal });
    }
  }

  const activeChange =
    change !== null &&
    (change.direction === 1 ? serverTotal <= change.totalBase : serverTotal >= change.totalBase)
      ? change
      : null;
  const optimisticTotal = activeChange
    ? Math.max(0, serverTotal + activeChange.direction)
    : serverTotal;

  /**
   * The total never goes down on its own.
   *
   * Even with the delta above, two fetches can disagree: Constellation answers
   * from a lagging index, a request can time out and the route then reports the
   * URI as unanswerable (`counts` becomes null), and the home page refetches
   * counts for a whole page of rows at once. Any of those can hand this
   * component a smaller number than the one already on screen, and a total that
   * ticks 12 → 11 → 12 reads as someone having taken their reaction back.
   *
   * The floor is keyed to the flush *and* to whether the viewer has a reaction
   * on it, so it resets the instant they remove one — that decrease is theirs
   * and must be visible immediately.
   */
  const floorKey = `${subject.uri}|${mine ? '1' : '0'}`;
  const floorRef = useRef<{ key: string; total: number }>({ key: floorKey, total: 0 });
  const floor = floorRef.current.key === floorKey ? floorRef.current.total : 0;
  const displayTotal = Math.max(optimisticTotal, floor);
  useEffect(() => {
    floorRef.current = { key: floorKey, total: displayTotal };
  });

  // `counts === null` is "we could not ask", which is also what the first
  // moments of the page look like. Once a number has been shown, the last one
  // stands rather than reverting to a placeholder — and a viewer who has just
  // reacted knows of at least one reaction whether or not the index answered,
  // so the placeholder must not come back over the top of their own.
  const totalKnown = counts !== null || displayTotal > 0;

  // The leading emoji is only known when the counts were hydrated per-emoji
  // (the permalink route); the batch route returns `byEmoji: []`, so a feed row
  // falls back to the viewer's own reaction and then to the first of the set.
  const topEmoji: ReactionEmoji =
    REACTION_EMOJIS.find((e) => e === counts?.byEmoji?.[0]?.emoji) ?? mineEmoji ?? REACTION_EMOJIS[0];

  // Picking a reaction takes the popover away, so focus has to be put back on
  // the control that opened it or it falls to <body>.
  const closePopoverAndRestoreFocus = () => {
    setOpen(false);
    triggerRef.current?.focus();
  };

  // Escape and outside-click, both only while the popover is up.
  useEffect(() => {
    if (!open) return;

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      setOpen(false);
      triggerRef.current?.focus();
    };

    const onPointerDown = (event: Event) => {
      const target = event.target;
      if (target instanceof Node && containerRef.current?.contains(target)) return;
      // Run before the browser's own focus handling for this press, so that a
      // click on something inert leaves focus on the trigger rather than
      // dropping it to <body> and losing the reader's place in the feed. A
      // click on something focusable still ends up there: the default action
      // follows this handler.
      if (
        popoverRef.current &&
        document.activeElement instanceof Node &&
        popoverRef.current.contains(document.activeElement)
      ) {
        triggerRef.current?.focus();
      }
      setOpen(false);
    };

    document.addEventListener('keydown', onKeyDown);
    // Capture, so a row that stops propagation on its own presses cannot leave
    // the popover stuck open.
    document.addEventListener('pointerdown', onPointerDown, true);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('pointerdown', onPointerDown, true);
    };
  }, [open]);

  // Opening with the keyboard has to land somewhere inside, or Tab continues
  // past the popover into the rest of the feed. The viewer's own reaction first
  // when there is one, because that is the button they came to press again.
  useEffect(() => {
    if (!open) return;
    const popover = popoverRef.current;
    if (!popover) return;
    const pressed = popover.querySelector<HTMLButtonElement>('button[aria-pressed="true"]');
    (pressed ?? popover.querySelector<HTMLButtonElement>('button'))?.focus();
  }, [open]);

  const handleContainerBlur = (event: React.FocusEvent<HTMLDivElement>) => {
    if (!open) return;
    const next = event.relatedTarget;
    if (next instanceof Node && containerRef.current?.contains(next)) return;
    // Tabbed past the last emoji. Close, but leave focus where it went.
    setOpen(false);
  };

  const runAction = async (action: () => void | Promise<void>) => {
    setBusy(true);
    try {
      // `onReact` is declared as `void | Promise<void>`, so the await is what
      // makes both shapes behave the same here.
      await action();
    } catch (err) {
      // The parent owns the `error` prop and is the one that can explain the
      // failure. Catching is still necessary: an ignored rejection from an
      // async handler is an unhandled rejection, which in a browser is a
      // console error the user cannot act on and in tests is a hard failure.
      console.error('Reaction failed:', err);
    } finally {
      setBusy(false);
    }
  };

  const handleEmojiClick = (emoji: ReactionEmoji) => {
    if (compact) closePopoverAndRestoreFocus();
    void runAction(() => (mine && mineEmoji === emoji ? onUnreact() : onReact(emoji)));
  };

  /**
   * Off, but still focusable.
   *
   * The control that goes busy here is the one the user just pressed, and a
   * focused element that gains the `disabled` attribute is blurred by the
   * browser — focus lands on <body>, so a keyboard user's next Tab starts again
   * from the top of the document, mid-reaction. `aria-disabled` announces the
   * same state, keeps the button where the user left it, and the presses it
   * still receives are turned away by the guards below.
   */
  const inert = disabled || busy;

  /**
   * One button, two placements: the popover in compact mode and the inline row
   * in full mode render the same control, so the pressed state, the labelling
   * and the 44px target cannot drift between the feed and the permalink.
   */
  const renderReactionButton = (emoji: ReactionEmoji, showCount: boolean) => {
    const base = emojiCounts.get(emoji) ?? 0;
    const count =
      activeChange && activeChange.emoji === emoji
        ? Math.max(0, base + activeChange.direction)
        : base;
    const pressed = mine && mineEmoji === emoji;
    const name = REACTION_EMOJI_LABELS[emoji];
    const countLabel = count > 0 ? `, ${reactionPhrase(count)}` : '';

    if (!signedIn) {
      return (
        <Link
          key={emoji}
          href="/auth/login"
          className={styles.emojiButton}
          aria-label={`Sign in to react with ${name}${countLabel}`}
        >
          <span aria-hidden="true" className={styles.emojiGlyph}>
            {emoji}
          </span>
          {showCount && count > 0 && (
            <span className={styles.emojiCount} aria-hidden="true">
              {formatCount(count)}
            </span>
          )}
        </Link>
      );
    }

    return (
      <button
        key={emoji}
        type="button"
        // aria-pressed carries the state; the label stays the same string
        // whether or not the next press adds or removes, because a label that
        // changes under the reader's cursor is announced as a new control.
        aria-pressed={pressed}
        aria-label={`${name}${countLabel}`}
        aria-disabled={inert || undefined}
        className={`${styles.emojiButton} ${pressed ? styles.emojiButtonPressed : ''}`}
        onClick={() => {
          if (inert) return;
          handleEmojiClick(emoji);
        }}
      >
        <span aria-hidden="true" className={styles.emojiGlyph}>
          {emoji}
        </span>
        {showCount && count > 0 && (
          <span className={styles.emojiCount} aria-hidden="true">
            {formatCount(count)}
          </span>
        )}
      </button>
    );
  };

  // Counts only appear next to the emoji once something has hydrated them;
  // otherwise every button would carry a bare, meaningless zero.
  const showPerEmojiCounts = emojiCounts.size > 0;

  const totalPhrase = totalKnown
    ? displayTotal === 0
      ? 'No reactions yet'
      : reactionPhrase(displayTotal)
    : 'Reaction count loading';
  const triggerLabel = mine
    ? `Change or remove your reaction. ${totalPhrase}`
    : `React to this flush. ${totalPhrase}`;

  // `reactors` is distinct DIDs, so it is never larger than the total but can
  // be much smaller — eight people can leave twenty reactions. It is only
  // filled in by the per-emoji route, so the sentence drops the clause rather
  // than claiming a flush was reacted to by nobody.
  const reactors = Math.min(safeCount(counts?.reactors), displayTotal);
  const summaryText =
    displayTotal === 0
      ? signedIn
        ? 'No reactions yet — be the first.'
        : 'No reactions yet.'
      : reactors > 0
        ? `${reactionPhrase(displayTotal)} from ${formatCount(reactors)} ${
            reactors === 1 ? 'person' : 'people'
          }`
        : reactionPhrase(displayTotal);

  const isScopeUpgrade = error === SCOPE_UPGRADE_REQUIRED;
  const plainError = error && !isScopeUpgrade ? error : null;

  /* Shared by the button and the signed-out link so the row does not change
     width on sign-in. `mineEmoji` is always null for a signed-out viewer, so
     the same expression serves both. */
  const triggerContent = (
    <>
      <span aria-hidden="true" className={styles.emojiGlyph}>
        {mineEmoji ?? topEmoji}
      </span>
      {totalKnown ? (
        displayTotal > 0 && (
          <span className={styles.count} aria-hidden="true">
            {formatCount(displayTotal)}
          </span>
        )
      ) : (
        // No `loading` prop exists on this component: `counts === null` is the
        // only signal that a number is on its way, and a skeleton says so
        // without asserting the zero that has not been counted yet.
        <Skeleton width="1.5rem" height="0.8rem" />
      )}
    </>
  );

  return (
    <div className={`${styles.bar} ${compact ? styles.barCompact : styles.barFull}`}>
      {compact ? (
        <div className={styles.compactWrap} ref={containerRef} onBlur={handleContainerBlur}>
          {signedIn ? (
            <button
              type="button"
              ref={triggerRef}
              // Deliberately no aria-haspopup: the only value that describes
              // this is "menu", and a set of toggle buttons is not a menu —
              // announcing one sets up arrow-key expectations the popover does
              // not meet. aria-expanded plus aria-controls is the whole story,
              // and aria-controls is omitted while closed rather than pointing
              // at an id that is not in the document.
              aria-expanded={open}
              aria-controls={open ? popoverId : undefined}
              aria-label={triggerLabel}
              aria-disabled={inert || undefined}
              className={`${styles.trigger} ${mine ? styles.triggerMine : ''}`}
              onClick={() => {
                if (inert) return;
                setOpen((wasOpen) => !wasOpen);
              }}
            >
              {triggerContent}
              {/* The pressed state is a border and a tick, not a tint: the
                  border alone is a 1px difference and the tint alone is colour
                  carrying meaning on its own. */}
              {mine && (
                <span aria-hidden="true" className={styles.mineTick}>
                  ✓
                </span>
              )}
            </button>
          ) : (
            <Link
              href="/auth/login"
              className={styles.trigger}
              aria-label={`Sign in to react to this flush. ${totalPhrase}`}
            >
              {triggerContent}
            </Link>
          )}

          {open && (
            <div
              id={popoverId}
              ref={popoverRef}
              role="group"
              aria-label="React to this flush"
              className={styles.popover}
            >
              {REACTION_EMOJIS.map((emoji) => renderReactionButton(emoji, showPerEmojiCounts))}
            </div>
          )}
        </div>
      ) : (
        <>
          <div
            role="group"
            aria-label="React to this flush"
            aria-busy={busy || undefined}
            className={styles.row}
          >
            {REACTION_EMOJIS.map((emoji) => renderReactionButton(emoji, showPerEmojiCounts))}
          </div>

          {totalKnown ? (
            <p className={styles.summary}>{summaryText}</p>
          ) : (
            <p className={styles.summary}>
              <span role="status" className={styles.visuallyHidden}>
                Loading reaction counts
              </span>
              <Skeleton width="9rem" height="0.9rem" />
            </p>
          )}
        </>
      )}

      {/* Both regions are rendered whether or not they have anything in them: a
          live region created in the same commit as its first message is usually
          not announced at all. */}
      <div role="status">
        {isScopeUpgrade && (
          <div className={styles.notice}>
            <p className={styles.noticeTitle}>
              <span aria-hidden="true">🔑</span> Sign out and back in to enable reactions
            </p>
            <p className={styles.noticeBody}>
              Reactions are new, and permission to write them is fixed when you sign in. Your
              session predates them, so your server is refusing to store one until you authorise
              again. Nothing you have posted is affected.
            </p>
            <Link href="/auth/login" className={styles.noticeLink}>
              Sign in again
            </Link>
          </div>
        )}
      </div>
      <div role="alert">{plainError && <p className={styles.error}>{plainError}</p>}</div>
    </div>
  );
}
