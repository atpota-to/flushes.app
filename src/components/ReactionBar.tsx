'use client';

import { useEffect, useId, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import Link from 'next/link';
// From the leaf module, not from '@/lib/api-client', which re-exports it: that
// module imports the AT Protocol SDK at its top, and this component is rendered
// by the home page, so importing the constant from there put ~130 kB of SDK in
// the feed's initial bundle. It is the same constant either way.
import { SCOPE_UPGRADE_REQUIRED } from '@/lib/scope-error';
import {
  REACTION_EMOJIS,
  RENDERABLE_REACTION_EMOJIS,
  QUICK_REACTION_EMOJIS,
  REACTION_EMOJI_LABELS,
  isAllowedReactionEmoji,
  isOfferedReactionEmoji,
} from '@/lib/reaction-emoji';
import type { ReactionEmoji } from '@/lib/reaction-emoji';
import { usePreferences } from '@/lib/preferences-context';
import type { InteractionCounts, StrongRef } from '@/lib/types/interactions';
import { useSignInHref } from '@/lib/useSignInHref';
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
  /**
   * Extra lines for the readout panel, under the summary. Full mode only.
   *
   * The drawer's sentence naming who reacted — "💩 you, @dame.is and 4 others" —
   * belongs in the same box as the count it elaborates on, and that box is the
   * one this component draws under the reel it reads out. But the sentence is
   * assembled from hydrated reactor records, which this component is not given
   * and has no business fetching, so the box is here and the line is passed in.
   */
  children?: ReactNode;
  /**
   * Whether to draw the reel at all. Full mode only.
   *
   * False where the drawer has put the dial in as the picker: the bar is still
   * wanted for its readout — the count and the sentence naming who reacted —
   * and a second set of thirty-two targets under the first would be two ways to
   * do one thing, arranged vertically.
   */
  showPicker?: boolean;
}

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
 * popover holding the picker; full mode lays the picker out inline with each
 * emoji's count for the permalink page, where the reactions are the point of
 * the section rather than an ornament on a row.
 *
 * Either way the picker opens on the short list and holds the rest behind one
 * press — see `visibleEmojis`.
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
  children = null,
  showPicker = true,
}: ReactionBarProps) {
  // Sign-in prompts come back to the page they were pressed on.
  const signInHref = useSignInHref();
  // Only the resolved list is needed now: `offered` below walks the renderable
  // set and asks this for membership, rather than branching on whether the
  // viewer has hidden anything at all.
  const { reactionEmojis } = usePreferences();
  const allowedByPreference = new Set<string>(reactionEmojis);

  const popoverId = useId();
  const reelId = useId();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [change, setChange] = useState<PendingChange | null>(null);

  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);

  const mine = myReactionUri !== null && myReactionUri !== '';
  // `.find` rather than a cast: `isAllowedReactionEmoji` returns a boolean and
  // narrows nothing, and this is a value we hand back to `onReact`, which is
  // typed to the set.
  //
  // Searched over the renderable set rather than the offered one. A viewer
  // holding a retired 🎉 must still be found here: this value is what marks
  // their button pressed and what the take-back path compares against, so
  // missing it would strand the reaction rather than merely fail to draw it.
  const mineEmoji: ReactionEmoji | null =
    RENDERABLE_REACTION_EMOJIS.find((e) => e === myEmoji) ?? null;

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
      // The full palette is a thing the viewer asked to see on one flush, not a
      // preference; a recycled row arriving already open would be the picker
      // deciding for them on every flush after the first.
      setExpanded(false);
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
   * One emoji's tally as it should read right now — the index's number, moved
   * by the viewer's own reaction while the index is still behind it.
   *
   * The same adjustment the total gets, applied per emoji, so a chip and the
   * summary above it cannot disagree about a reaction the viewer just made.
   */
  const displayCountFor = (emoji: ReactionEmoji): number => {
    const base = emojiCounts.get(emoji) ?? 0;
    return activeChange && activeChange.emoji === emoji
      ? Math.max(0, base + activeChange.direction)
      : base;
  };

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

  // The leading emoji is only known once something has broken the total down.
  // `byEmoji` can arrive empty — an index that does not tally per emoji, a row
  // whose reactions have not been fetched — so this falls back to the viewer's
  // own reaction and then to the first of the set.
  // Renderable rather than offered, for the same reason as `mineEmoji`: the
  // most-reacted glyph on a flush can be a retired one, and this is the face
  // the collapsed summary wears.
  const topEmoji: ReactionEmoji =
    RENDERABLE_REACTION_EMOJIS.find((e) => e === counts?.byEmoji?.[0]?.emoji) ??
    mineEmoji ??
    REACTION_EMOJIS[0];

  /**
   * The picker at rest, and the picker once asked.
   *
   * The set is the whole flush palette now, which is more than a reel of 44px
   * buttons should open with — so collapsed it shows the eight of
   * `QUICK_REACTION_EMOJIS`, and the toggle at the end of the reel reveals the
   * rest. Palette order either way, so an emoji does not move when the reel
   * grows around it.
   *
   * Two things join the eight while collapsed, and both are corrections rather
   * than decoration. An emoji this flush has already collected has a count to
   * show, and hiding it would leave the summary counting reactions that appear
   * on none of the visible buttons. The viewer's own is stronger still: the way
   * to take a reaction back is to press it again, so a 🍦 tucked behind "show
   * more" would be one they could not remove without first knowing to go
   * looking for it.
   */
  /**
   * The set this reel may draw from, once /settings has had its say.
   *
   * Switching an emoji off takes it out of the picker, but not out of a flush
   * that has already collected it, and not out of your own reaction. Both
   * exceptions are about the numbers staying honest rather than about the
   * palette: the summary line counts every reaction on the flush, so a tally
   * with no button under it would leave the reel adding up to less than the
   * total it prints — and pressing your own again is how you take it back, so
   * hiding that one would strand a reaction with no way to remove it.
   *
   * The same two exceptions are what let a *retired* glyph back in, which is
   * why this walks the renderable set rather than the offered one. 🎉 is no
   * longer something anybody can choose, but a flush that already carries four
   * of them has a tally to account for, and the person who left one needs the
   * button to take it back. A retired glyph nobody here has used is admitted by
   * neither clause and simply never appears.
   */
  const offered: readonly ReactionEmoji[] = RENDERABLE_REACTION_EMOJIS.filter(
    (emoji) =>
      (isOfferedReactionEmoji(emoji) && allowedByPreference.has(emoji)) ||
      (emojiCounts.get(emoji) ?? 0) > 0 ||
      emoji === mineEmoji,
  );

  const visibleEmojis: readonly ReactionEmoji[] = expanded
    ? offered
    : offered.filter(
        (emoji) =>
          QUICK_REACTION_EMOJIS.includes(emoji) ||
          (emojiCounts.get(emoji) ?? 0) > 0 ||
          emoji === mineEmoji,
      );
  const hiddenCount = offered.length - visibleEmojis.length;

  /**
   * What this flush has actually collected — the reel filtered down to the
   * emoji somebody chose, which is the only part of it worth drawing when the
   * dial is the picker.
   *
   * Without this, a phone can read the total ("3 reactions from 2 people") and
   * has no way to see *which* emoji those were: the reel that carries the
   * per-emoji tallies is not drawn, and the dial shows the count for one emoji
   * at a time, so finding the three that landed means spinning past thirty that
   * did not.
   *
   * Palette order rather than most-used-first, matching the reel: these are
   * live buttons, and a row that resorts itself under the thumb that just
   * pressed it moves the next chip somewhere new. The viewer's own is admitted
   * whatever its tally, because pressing it again is how it comes back off.
   */
  const tallied: readonly ReactionEmoji[] = RENDERABLE_REACTION_EMOJIS.filter(
    (emoji) => displayCountFor(emoji) > 0 || emoji === mineEmoji,
  );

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
    const count = displayCountFor(emoji);
    const pressed = mine && mineEmoji === emoji;
    const name = REACTION_EMOJI_LABELS[emoji];
    const countLabel = count > 0 ? `, ${reactionPhrase(count)}` : '';

    if (!signedIn) {
      return (
        <Link
          key={emoji}
          href={signInHref}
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

  /**
   * The last chip in the reel: the rest of the palette, or the way back.
   *
   * A chip rather than a line of text under the reel, so it lands in the grid
   * as one more 44px target and the reel keeps its shape. It is never held
   * inert with the emoji around it — nothing here is written to a PDS, and a
   * viewer waiting out somebody else's slow round trip should still be able to
   * look through the palette.
   *
   * Collapsed and with nothing left to reveal (every emoji in the set is
   * already on the flush) there is no chip at all, rather than one that opens
   * onto the same reel.
   */
  const renderMoreButton = () => {
    if (!expanded && hiddenCount === 0) return null;

    return (
      <button
        type="button"
        aria-expanded={expanded}
        aria-controls={compact ? popoverId : reelId}
        aria-label={
          expanded
            ? 'Show fewer reactions'
            : `Show all ${formatCount(offered.length)} reactions`
        }
        className={`${styles.emojiButton} ${styles.moreButton}`}
        onClick={() => setExpanded((wasExpanded) => !wasExpanded)}
      >
        {/* U+2212, the minus sign, rather than the hyphen-minus on the keyboard:
            it is the character cut to match the "+" it replaces, and a hyphen at
            --text-lg is a third of that width and reads as a speck. */}
        <span aria-hidden="true" className={styles.moreGlyph}>
          {expanded ? '−' : '+'}
        </span>
        {!expanded && (
          <span aria-hidden="true" className={styles.moreCount}>
            {formatCount(hiddenCount)}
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
        ? 'No reactions yet. Be the first.'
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
              href={signInHref}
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
              {visibleEmojis.map((emoji) => renderReactionButton(emoji, showPerEmojiCounts))}
              {renderMoreButton()}
            </div>
          )}
        </div>
      ) : (
        <>
          {showPicker && (
            <div
              id={reelId}
              role="group"
              aria-label="React to this flush"
              aria-busy={busy || undefined}
              className={styles.row}
            >
              {visibleEmojis.map((emoji) => renderReactionButton(emoji, showPerEmojiCounts))}
              {renderMoreButton()}
            </div>
          )}

          {/* The same well, holding only what the flush has: with the reel gone
              this is the one place the emoji behind the total are named. Chips
              rather than a static line, because a tally the viewer can join by
              pressing is what a reaction count is everywhere else in this app —
              and this is not the second picker the reel would have been, since
              nothing appears here that somebody has not already chosen.

              Counts unconditionally, unlike the reel: every chip in this row is
              here *because* it has one. The exception is the viewer's own on a
              flush whose per-emoji tallies never arrived, which draws bare
              rather than claiming a number nobody counted. */}
          {!showPicker && tallied.length > 0 && (
            <div
              role="group"
              aria-label="Reactions on this flush"
              aria-busy={busy || undefined}
              className={styles.row}
            >
              {tallied.map((emoji) => renderReactionButton(emoji, true))}
            </div>
          )}

          {/* The readout: what the reel above adds up to, and who it came from.
              A surface of its own rather than two lines loose on the drawer's
              ground, so the drawer reads as three padded blocks — pick, tally,
              talk — instead of one block, two orphan lines and another block.
              Always populated: the summary is a sentence or a placeholder, never
              nothing, so this never draws an empty box. */}
          <div className={styles.readout}>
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
            {children}
          </div>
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
            <Link href={signInHref} className={styles.noticeLink}>
              Sign in again
            </Link>
          </div>
        )}
      </div>
      <div role="alert">{plainError && <p className={styles.error}>{plainError}</p>}</div>
    </div>
  );
}
