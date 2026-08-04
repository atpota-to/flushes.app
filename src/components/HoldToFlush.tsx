'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import styles from './HoldToFlush.module.css';
import { tick } from '@/lib/motion';
import { blowBubbles } from '@/lib/soap';
import { swallowTapAfterRelease } from '@/lib/ghost-tap';
import { useSound } from '@/lib/sound-context';

/**
 * Lean on the handle to publish.
 *
 * Hold the button and the bowl fills; at the top it goes. A flush is a record
 * written into somebody's own repository and it is public the moment it lands,
 * so a deliberate press is a better fit than a hair trigger — and this is the
 * one button in the app where holding it is the thing the app is named after.
 *
 * A water line rather than a progress ring. A ring is a spinner with a
 * beginning and an end and it belongs to any app at all; a level rising behind
 * the label is the only progress indicator this particular app could have. It
 * is also the more honest shape for what is being measured, because what fills
 * is the button itself.
 *
 * Accessibility, which is the part worth being careful about:
 *
 * A press-and-hold is not a path-based gesture, so WCAG 2.5.1 does not apply,
 * but a control that ignores a plain press would still be a bad one. So a press
 * that is too short is never silently dropped — the level falls back and the
 * label says what to do instead, which teaches the control in one try rather
 * than leaving somebody pressing a button that appears to be broken.
 *
 * The keyboard gets the same rule through the same code path: holding Enter or
 * Space fills it, releasing early says so. Nothing here is pointer-only, and
 * the hold is the same length either way — a control that published instantly
 * for one input and demanded a hold from another would be two different
 * buttons wearing one label.
 *
 * Under reduced motion the hold still applies and the level still moves: this
 * is feedback about what the control is doing, not decoration, and removing it
 * would leave the button silent for exactly the people least able to guess.
 * What goes is the wobble on the surface and the bubbles at the end.
 */

/** How long the handle has to be held. Long enough to be deliberate, short
 *  enough that nobody wonders whether the button is broken. */
const HOLD_MS = 700;

/** How long "Hold it down" stays up after a press that let go early. */
const NUDGE_MS = 1600;

interface HoldToFlushProps {
  /** Runs when the hold completes. Errors are the caller's to show. */
  onComplete: () => void;
  disabled?: boolean;
  /** The caller's in-flight state; the button locks and says so. */
  busy?: boolean;
  /** Resting label. */
  children: React.ReactNode;
  /** Label while the caller is working. */
  busyLabel?: string;
  className?: string;
}

export default function HoldToFlush({
  onComplete,
  disabled = false,
  busy = false,
  children,
  busyLabel = 'Flushing…',
  className = '',
}: HoldToFlushProps) {
  const { play } = useSound();

  const [fill, setFill] = useState(0);
  const [holding, setHolding] = useState(false);
  const [nudge, setNudge] = useState(false);

  const raf = useRef(0);
  const startedAt = useRef(0);
  const fired = useRef(false);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const nudgeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Held down and repeating: a keyboard sends keydown over and over while a key
  // is down, and each repeat would otherwise restart the hold from zero.
  const keyDown = useRef(false);
  // Whether a finger or a cursor is on the button right now, as opposed to a
  // key. It decides whether the completed hold has a release still to come —
  // see the note in `complete`.
  const pointerDown = useRef(false);

  const stopLoop = useCallback(() => {
    if (raf.current) cancelAnimationFrame(raf.current);
    raf.current = 0;
  }, []);

  useEffect(
    () => () => {
      stopLoop();
      if (nudgeTimer.current) clearTimeout(nudgeTimer.current);
    },
    [stopLoop],
  );

  const complete = useCallback(() => {
    fired.current = true;
    stopLoop();
    setFill(1);
    setHolding(false);

    // This is the one control in the app that acts while the finger is still
    // down, and what it does is close the sheet it lives in. The gesture is not
    // over: the browser will finish it with a click aimed wherever the finger
    // comes up, which by then is the feed. Posting a flush would open a sheet
    // for a stranger's flush, and nothing about that reads as a bug you caused.
    // So the tail of this press is swallowed. Only for a press — a hold
    // finished on the keyboard has no release left to send.
    if (pointerDown.current) swallowTapAfterRelease();

    tick([12, 40, 24]);
    play('flush');
    blowBubbles(buttonRef.current, { count: 10, rise: 150, size: [8, 22] });
    onComplete();
    // Drains once the caller has had the event. If the post fails the caller
    // shows the error and the button is ready to be held again.
    window.setTimeout(() => setFill(0), 420);
  }, [onComplete, play, stopLoop]);

  const begin = useCallback(() => {
    if (disabled || busy || raf.current) return;
    fired.current = false;
    setNudge(false);
    setHolding(true);
    startedAt.current = performance.now();
    play('clunk');
    tick(8);

    const step = (now: number) => {
      const progress = Math.min(1, (now - startedAt.current) / HOLD_MS);
      setFill(progress);
      if (progress >= 1) {
        complete();
        return;
      }
      raf.current = requestAnimationFrame(step);
    };
    raf.current = requestAnimationFrame(step);
  }, [busy, complete, disabled, play]);

  const end = useCallback(() => {
    if (!raf.current && !holding) return;
    stopLoop();
    setHolding(false);

    if (fired.current) return;

    // Let go early. Never silently dropped — the level falls back and the
    // button says what it wanted, which is how anyone who simply tapped it
    // finds out what kind of button this is.
    setFill(0);
    setNudge(true);
    if (nudgeTimer.current) clearTimeout(nudgeTimer.current);
    nudgeTimer.current = setTimeout(() => setNudge(false), NUDGE_MS);
  }, [holding, stopLoop]);

  const label = busy ? busyLabel : nudge ? 'Hold it down' : children;

  return (
    <button
      ref={buttonRef}
      type="button"
      className={`${styles.hold} ${className} ${holding ? styles.holding : ''} ${
        nudge ? styles.nudging : ''
      }`}
      style={{ '--fill': String(fill) } as React.CSSProperties}
      disabled={disabled || busy}
      // This button already knocks the handle on press and flushes on
      // completion, so the delegated tap in ButtonSounds would be a third
      // sound over the top of them.
      data-sound="none"
      // While the caller is working the visible label is "Flushing…" and that
      // is the whole story; the rest of the time the label speaks for itself.
      aria-label={busy ? busyLabel : undefined}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        // Keeps the fill running if the finger slides off the button, and stops
        // the press being stolen by a scroll.
        try {
          event.currentTarget.setPointerCapture(event.pointerId);
        } catch {
          // Nothing to capture.
        }
        pointerDown.current = true;
        begin();
      }}
      onPointerUp={() => {
        pointerDown.current = false;
        end();
      }}
      onPointerCancel={() => {
        pointerDown.current = false;
        end();
      }}
      onKeyDown={(event) => {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        // A button fires click on Enter and Space; this control is doing its own
        // thing with both, so the native activation must not also happen.
        event.preventDefault();
        if (keyDown.current) return;
        keyDown.current = true;
        begin();
      }}
      onKeyUp={(event) => {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        keyDown.current = false;
        end();
      }}
      // Focus can leave mid-hold — a screen reader moving on, a window losing
      // focus — and a fill left running would complete unattended. It is also
      // where the press flag gets cleared when a successful post closed the
      // sheet out from under the finger, since the button is no longer on
      // screen to be released over.
      onBlur={() => {
        keyDown.current = false;
        pointerDown.current = false;
        end();
      }}
    >
      {/* The water, and only when there is any.

          The crest sits 3px above the level so that it reads as a meniscus
          rather than a bar cap — which means that at rest, with the level at
          zero and pinned to the bottom of the pill, half of it was still inside
          the button: a white line lying across the bottom edge of every dry
          button on the page. Nothing was filling, so there was no surface for
          it to be the top of.

          `holding` as well as `fill`, so it is there from the frame the press
          lands rather than from the first frame the loop reports progress on.

          aria-hidden: the label already says what is happening, and a rising
          div announced as anything would be noise. */}
      {(holding || fill > 0) && (
        <span className={styles.water} aria-hidden="true">
          <span className={styles.crest} />
        </span>
      )}
      <span className={styles.label}>{label}</span>
    </button>
  );
}

/** Exported for anything that needs to match the timing. */
export { HOLD_MS };
