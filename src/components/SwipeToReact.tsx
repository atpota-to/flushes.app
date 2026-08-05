'use client';

import React, { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import styles from './SwipeToReact.module.css';
import { prefersReducedMotion, tick } from '@/lib/motion';
import { useSound } from '@/lib/sound-context';
import { usePreferences } from '@/lib/preferences-context';
import type { ReactionEmoji } from '@/lib/reaction-emoji';

/**
 * Drag a row sideways to react to it.
 *
 * Left hands them a square, right hands them a plunger. Two directions rather
 * than one because a single-direction swipe has to be learned before it is
 * useful, where a row that answers to both is discovered by anyone who pushes
 * it either way — and the two glyphs are the two the feed reaches for most.
 *
 * This is a shortcut to the reaction bar in the sheet, never a replacement for
 * it. Everything here is unreachable by keyboard on purpose: a swipe has no
 * keyboard equivalent worth inventing, and the accessible route already exists
 * one tap away. Nothing in this component enters the accessibility tree, so a
 * screen-reader user meets the row exactly as they did before it was added.
 */

/** Finger travel, in CSS pixels, before a horizontal drag is claimed. */
const CLAIM = 10;

/** How far the row can travel, and how hard it gets to pull past that. */
const MAX = 120;
const RESIST = 110;

/** Travel at which the reaction is armed — about 85px of finger. */
const THRESHOLD = 64;

/**
 * Which glyph each direction leaves.
 *
 * A setting now — see `DEFAULT_SWIPE_LEFT` / `DEFAULT_SWIPE_RIGHT`, which are
 * the two this shipped with and remain the answer for anybody who never opens
 * /settings. It is the setting most worth having of the lot: this gesture is
 * two of the fifty-five reactions bound to the only input on the row, so the
 * pair being *yours* is the difference between a shortcut and somebody else's
 * shortcut.
 *
 * Deliberately not filtered against the hidden-emoji lists. Choosing one here
 * is a more specific act than leaving it in a palette, and a swipe that quietly
 * stopped working because of a change made on a different screen would be the
 * hardest kind of setting to debug from the outside.
 */

/**
 * Remembers that this device has been shown that rows can be swiped.
 *
 * Named like the other keys this app writes (`flushes-donate-note`,
 * `flushes-emoji-lift`), and deliberately not scoped to an account: it is a
 * fact about what a person has been taught, and signing out is not a reason to
 * teach them again.
 */
export const SWIPE_HINT_KEY = 'flushes-swipe-hint';

/** How long after the row settles the hint runs. Long enough that the feed's
 *  own entrance is over and the eye has landed. */
const HINT_DELAY_MS = 1100;

/** Matches the keyframe in the module. */
const HINT_MS = 1250;

/** Writes the flag, swallowing a storage failure. Worst case the hint runs
 *  once more on a device that cannot remember anything. */
function markHintSeen(): void {
  try {
    window.localStorage.setItem(SWIPE_HINT_KEY, '1');
  } catch {
    // Nothing to do.
  }
}

type Side = 'left' | 'right';

interface SwipeToReactProps {
  children: ReactNode;
  /** Classes for the card itself — this component renders it. */
  className?: string;
  /** Passed through; the feed marks optimistic rows busy. */
  busy?: boolean;
  /**
   * No session, or a row whose record does not exist yet. The gesture is
   * inert — not merely uncommitted — so a signed-out visitor never drags a row
   * to a login prompt they did not ask for.
   */
  disabled?: boolean;
  /** The viewer's reaction on this row, if any. Swiping it again takes it back. */
  currentEmoji?: string | null;
  /**
   * Whether this row is the one allowed to demonstrate the gesture.
   *
   * The feed passes it for its first real row and nothing else. Being allowed
   * is not the same as doing it: the component still checks that it has never
   * happened on this device, that the gesture is live, and that motion is
   * wanted.
   */
  hint?: boolean;
  onReact: (emoji: ReactionEmoji) => void | Promise<void>;
  onUnreact: () => void | Promise<void>;
}

export default function SwipeToReact({
  children,
  className = '',
  busy,
  disabled = false,
  currentEmoji = null,
  hint = false,
  onReact,
  onUnreact,
}: SwipeToReactProps) {
  const { play } = useSound();
  const { preferences } = usePreferences();
  const LEFT_EMOJI = preferences.swipeLeftEmoji;
  const RIGHT_EMOJI = preferences.swipeRightEmoji;

  const [side, setSide] = useState<Side>('left');
  const [armed, setArmed] = useState(false);
  const [swiping, setSwiping] = useState(false);
  const [settling, setSettling] = useState(false);
  const [hinting, setHinting] = useState(false);

  // Refs rather than state for everything the pointer handlers read: a move
  // handler that depended on rendered state would act on the previous frame's
  // numbers at 120Hz.
  const hostRef = useRef<HTMLDivElement>(null);
  const startX = useRef(0);
  const startY = useRef(0);
  /** A pending write, coalesced into one per frame. */
  const frame = useRef(0);
  /**
   * Whether a pointer is actually down on this row.
   *
   * Load-bearing on a desktop, where pointermove fires on plain hover with no
   * button pressed at all. Without this the handler ran against a startX that
   * no press had ever set — so dx was the cursor's whole x coordinate, several
   * hundred pixels, and the gesture claimed itself the moment the mouse crossed
   * a row. Every row hovered slid open and stayed there, because a hover is
   * never followed by a pointerup to put it back.
   */
  const pressed = useRef(false);
  /** Which pointer owns the drag. A second finger elsewhere must not drive it. */
  const activeId = useRef<number | null>(null);
  const claimed = useRef(false);
  const abandoned = useRef(false);
  const armedRef = useRef(false);
  const offsetRef = useRef(0);
  // Set when a drag is claimed, read by the click suppressor below, and
  // cleared by it. A pointerup at the end of a swipe is followed by a click on
  // whatever is under the finger — which here is the row's own button, and it
  // opens the sheet.
  const swallowClick = useRef(false);

  /**
   * Moves the row, without going through React.
   *
   * The offset used to be state, which meant a re-render of this component and
   * everything inside it — the whole row — for every pointermove. On a 120Hz
   * screen that is 120 reconciliations a second to animate one transform the
   * component already knows the answer for, and React treats pointermove as a
   * continuous-priority update it is free to defer, so the row visibly lagged
   * the finger and dropped frames under any other load. This is the same rule
   * EmojiDial follows for the same reason: what moves is written to the DOM,
   * and state is kept for the things that are genuinely discrete — which side
   * is showing, whether it is armed, whether a drag is live.
   *
   * Writes are coalesced into one per frame, because a high-rate pointer sends
   * several events between paints and only the last of them can be seen.
   */
  const writeOffset = useCallback((px: number) => {
    offsetRef.current = px;
    if (frame.current) return;
    frame.current = requestAnimationFrame(() => {
      frame.current = 0;
      hostRef.current?.style.setProperty('--swipe-x', `${offsetRef.current.toFixed(1)}px`);
    });
  }, []);

  useEffect(
    () => () => {
      if (frame.current) cancelAnimationFrame(frame.current);
    },
    [],
  );

  const emojiFor = (which: Side) => (which === 'left' ? LEFT_EMOJI : RIGHT_EMOJI);

  /** Whether releasing now would take a reaction back rather than add one. */
  const removes = armed && currentEmoji === emojiFor(side);

  const reset = useCallback(() => {
    pressed.current = false;
    activeId.current = null;
    claimed.current = false;
    abandoned.current = false;
    armedRef.current = false;
    writeOffset(0);
    setArmed(false);
    setSwiping(false);
  }, [writeOffset]);

  const onPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (disabled) return;
    // Mouse: primary button only. Touch and pen report 0 here too.
    if (event.button !== 0) return;
    pressed.current = true;
    activeId.current = event.pointerId;
    startX.current = event.clientX;
    startY.current = event.clientY;
    claimed.current = false;
    abandoned.current = false;
    setSettling(false);
  };

  const onPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    // A hover is not a drag. See `pressed` above — this one line is the
    // difference between a row that answers to a finger and a row that opens
    // whenever a mouse passes over it.
    if (!pressed.current || event.pointerId !== activeId.current) return;
    if (disabled || abandoned.current) return;

    const dx = event.clientX - startX.current;
    const dy = event.clientY - startY.current;

    if (!claimed.current) {
      // The gesture is not ours until it is clearly horizontal. A finger that
      // moves down first is scrolling the feed, and claiming it would stop the
      // page dead — touch-action: pan-y in the stylesheet lets the browser
      // keep that case, and this is the pointer-event half of the same rule.
      if (Math.abs(dy) > CLAIM && Math.abs(dy) > Math.abs(dx)) {
        abandoned.current = true;
        return;
      }
      if (Math.abs(dx) < CLAIM) return;

      claimed.current = true;
      swallowClick.current = true;
      setSwiping(true);
      // The first few pixels of the drag will have selected a word or two of
      // the flush text. Dropping the selection on claim is what stops a swipe
      // leaving a blue smear across the row it just sprang back from.
      try {
        document.getSelection()?.removeAllRanges();
      } catch {
        // Selection is not available in every embedding.
      }
      try {
        event.currentTarget.setPointerCapture(event.pointerId);
      } catch {
        // A pointer that has already been released cannot be captured.
      }
    }

    const nextSide: Side = dx < 0 ? 'left' : 'right';
    setSide(nextSide);

    // Asymptotic: the row approaches MAX and never passes it, however hard the
    // drag. A linear follow would let a wide gesture throw the row off the card.
    const travel = MAX * (1 - Math.exp(-Math.abs(dx) / RESIST));
    writeOffset(dx < 0 ? -travel : travel);

    const nowArmed = travel >= THRESHOLD;
    if (nowArmed !== armedRef.current) {
      armedRef.current = nowArmed;
      setArmed(nowArmed);
      if (nowArmed) {
        tick(10);
        play('swipe');
      }
    }
  };

  const finish = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.pointerId !== activeId.current) return;
    pressed.current = false;
    activeId.current = null;

    if (!claimed.current) {
      reset();
      return;
    }

    try {
      event.currentTarget.releasePointerCapture(event.pointerId);
    } catch {
      // Already released.
    }

    const commit = armedRef.current;
    const emoji = emojiFor(offsetRef.current < 0 ? 'left' : 'right');
    const takeBack = currentEmoji === emoji;

    // Spring the row home first, so the card is back under the finger before
    // any round trip resolves. The write is not awaited: the feed owns the
    // count and the sheet owns the busy state, and a row that sat displaced
    // until the PDS answered would read as the gesture having jammed.
    setSettling(true);
    setSwiping(false);
    // NOT written here. The transition that animates the row home lives on
    // .settling, and React applies that class on the next commit — so zeroing
    // the offset now would snap the row back before there was anything to
    // transition. The effect below does it once the class is on.
    armedRef.current = false;
    setArmed(false);
    claimed.current = false;

    if (commit) {
      tick(16);
      play('drop');
      // Somebody who has done it does not need to be shown it. Written here as
      // well as when the hint runs, so a person who finds the gesture on their
      // own is never demonstrated to afterwards.
      markHintSeen();
      void (takeBack ? onUnreact() : onReact(emoji));
    }
  };

  /**
   * Sends the row home once the settle transition is actually on it.
   *
   * finish() sets `settling` but deliberately does not zero the offset: React
   * applies the class on the next commit, and writing 0 before then would snap
   * the row back with nothing to animate. This runs after that commit, so the
   * transition has a start value and a class to run under.
   */
  useEffect(() => {
    if (!settling) return;
    writeOffset(0);
  }, [settling, writeOffset]);

  /**
   * Eats the click that follows a swipe.
   *
   * Capture phase on the card, which is an ancestor of the row's own button, so
   * this runs before the button's handler and can stop it opening the sheet.
   * Only ever swallows one, and only one that a claimed drag put there.
   */
  const onClickCapture = (event: React.MouseEvent<HTMLDivElement>) => {
    if (!swallowClick.current) return;
    swallowClick.current = false;
    event.preventDefault();
    event.stopPropagation();
  };

  /**
   * Show the gesture once, on the first row, and never again.
   *
   * A swipe is invisible. There is nothing on a row that says it moves, and
   * the reaction bar in the sheet is a perfectly good route, so somebody could
   * use this app for a year without discovering it. One nudge — the row slides
   * far enough to uncover the well, holds long enough for the glyph to be
   * read, and comes back — is the whole of the teaching.
   *
   * Once per device, ever, and the flag is written the moment it starts rather
   * than when it finishes: a tab closed mid-nudge has still been shown.
   *
   * Not under reduced motion, and not while the gesture is inert. Demonstrating
   * a control to somebody who is signed out, or on a row whose record does not
   * exist yet, would be teaching them something they cannot do.
   */
  useEffect(() => {
    if (!hint || disabled) return;
    if (prefersReducedMotion()) return;

    let seen = true;
    try {
      seen = window.localStorage.getItem(SWIPE_HINT_KEY) === '1';
    } catch {
      // Storage unavailable. Treating that as "already seen" is the right
      // failure: a demonstration that cannot promise to stop is one that
      // should not start.
    }
    if (seen) return;

    const startAt = window.setTimeout(() => {
      markHintSeen();
      setSide('left');
      setHinting(true);
      window.setTimeout(() => setHinting(false), HINT_MS);
    }, HINT_DELAY_MS);

    return () => window.clearTimeout(startAt);
  }, [hint, disabled]);

  const hostClass = [
    className,
    styles.host,
    swiping ? styles.swiping : '',
    settling ? styles.settling : '',
    hinting ? styles.hinting : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div
      className={hostClass}
      aria-busy={busy || undefined}
      ref={hostRef}
      onPointerDown={disabled ? undefined : onPointerDown}
      onPointerMove={disabled ? undefined : onPointerMove}
      onPointerUp={disabled ? undefined : finish}
      onPointerCancel={disabled ? undefined : finish}
      onClickCapture={onClickCapture}
      // A row carries two links — the handle and the timestamp — and a drag
      // that starts on either one is a native link drag as far as the browser
      // is concerned. It takes the pointer stream with it: the sequence ends in
      // pointercancel, the swipe never claims, and the mouseup lands as a click
      // that opens the sheet. So the whole right-hand end of every row, which
      // is where a leftward swipe naturally begins, was dead to the gesture.
      // Cancelling the drag here rather than setting draggable={false} on each
      // link keeps it one rule that covers anything the row grows later,
      // images included.
      onDragStart={(event) => event.preventDefault()}
    >
      {/* The well the row uncovers. Rendered at all times rather than mounted
          on first drag — a node appearing mid-gesture cannot be transitioned
          from anything, so the colour would pop in a frame late. */}
      {!disabled && (
        <span
          className={styles.well}
          data-side={side}
          data-hinting={hinting ? '' : undefined}
          data-armed={armed ? '' : undefined}
          data-remove={removes ? '' : undefined}
          aria-hidden="true"
        >
          <span className={styles.wellEmoji}>{emojiFor(side)}</span>
        </span>
      )}
      {/* The part that moves. A wrapper rather than a transform on the row
          itself, because the row is the page's markup and this component has
          no selector for it — and because the transform must not exist at rest:
          a permanent one would trap the milestone sticker's z-index in a
          stacking context and let the next row paint over it. */}
      <div
        className={styles.slide}
        onTransitionEnd={(event) => {
          // transitionend bubbles, so anything inside the row that transitions
          // — the emoji well, a hovered link — would otherwise end the settle.
          if (event.target !== event.currentTarget) return;
          if (event.propertyName !== 'transform') return;
          setSettling(false);
        }}
      >
        {children}
      </div>
    </div>
  );
}
