'use client';

import { useCallback, useEffect, useId, useRef } from 'react';
import { prefersReducedMotion, tick } from '@/lib/motion';
import { useSound } from '@/lib/sound-context';
import styles from './EmojiDial.module.css';

interface EmojiDialProps {
  /** The palette, in the order it is laid around the rim. */
  emojis: readonly string[];
  /** Spoken names, keyed by glyph — a chip whose only content is an emoji has
   *  the emoji as its accessible name unless something says otherwise. */
  labels: Readonly<Record<string, string>>;
  /** The emoji under the lens. The dial is controlled: it never picks its own. */
  value: string;
  /** Fired once per detent as the dial turns, with the glyph now under the lens. */
  onChange: (emoji: string) => void;
  /**
   * Fired when the lens itself is tapped. Optional, and the difference between
   * the dial's two jobs: the composer's dial IS the selection (the form's own
   * submit commits it), whereas the reaction dial aims and then needs a press to
   * mean "this one".
   */
  onCommit?: (emoji: string) => void;
  /** The viewer's existing reaction, marked as it passes under the lens. */
  activeEmoji?: string | null;
  /** Names the dial for assistive tech: "Pick an emoji for your flush". */
  label: string;
  disabled?: boolean;
}

/* ==========================================================================
   Geometry

   The hub sits far below the bottom edge and whatever wraps this clips it, so
   all anyone sees is the crown of a much larger disc.

   The dial shows two emoji either side of the one under the lens and nothing
   else. That is what sets everything below. PITCH is the arc distance between
   two of them, and it has to clear the focused chip's radius plus its
   neighbour's — 32 + 22, so 62 leaves 8px of air. STEP falls out of PITCH and
   RADIUS rather than being fixed, which makes RADIUS a pure curvature knob: it
   changes how deep the arch is without moving the emoji further apart. At 340
   the outermost visible pair sits 22px below the crown, which is a gentle
   curve rather than a hoop.
   ========================================================================== */

const RADIUS = 340;
/** Arc distance between two emoji. Set by how big the focused one is. */
const PITCH = 62;
/** Radians per emoji. */
const STEP = PITCH / RADIUS;
/** Distance from the top of the box down to the crown of the disc. */
const CROWN = 42;
/** How far inside the rim the notches ride. */
const NOTCH_INSET = 58;

/**
 * The size ramp.
 *
 * `1.39` puts the focused chip at 64px against the 46px the CSS gives it, and
 * `0.42` is a steep enough falloff that the pair either side read as peripheral
 * rather than as equals: 64px, 45px, 35px.
 */
const FOCUS_SCALE = 1.39;
const SCALE_FALLOFF = 0.42;

/**
 * Where the band ends.
 *
 * Full opacity out to `FADE_FROM` and gone by `FADE_TO`, which is what holds
 * the answer at two either side. The fade has to finish past the last emoji
 * anybody is meant to see rather than at it — a chip that appeared at its
 * final opacity would pop into the band as the dial turned, and the third one
 * along is only ever on screen while it is on its way in or out.
 */
const FADE_FROM = 1.4;
const FADE_TO = 3;

/* --------------------------------------------------------------------------
   The release

   The dial does not coast. Letting go picks the detent it is going to land on
   there and then, and the frames after that are an ease onto that one number.

   It used to hand the residual velocity to a friction decay and let the two
   discover a stopping point between them, which is how a picker drifts: at
   0.93 a frame a firm flick is worth about fourteen frames of travel, so the
   emoji you released on was rarely the emoji you got. Deciding first also
   means the throw can be bounded, which friction cannot be.
   -------------------------------------------------------------------------- */

/**
 * Below this, letting go means "stop here" rather than "carry on".
 *
 * Without it every release throws something, including the slow deliberate
 * drag somebody uses to land on one particular emoji — which arrived one past
 * it, every time. Placing carefully and flicking are two different gestures and
 * this is the line between them. In emoji per frame.
 */
const FLICK_MIN = 0.12;
/** Frames of glide a release is credited with, for choosing its target. */
const PROJECTION = 6;
/** The most a single flick may carry, in emoji. A drag is how you go further. */
const MAX_COAST = 3;
/** Share of the remaining gap closed each frame — ~170ms to arrive. */
const APPROACH = 0.22;
/** A fast sweep crosses a lot of detents; nobody wants a buzz for each. */
const TICK_SPEED_LIMIT = 0.35;
/** Enough travel to count as a spin rather than a tap. */
const TAP_SLOP = 6;

/** Signed distance to item `i` on a ring of `n`, so the palette wraps. */
function ringDelta(i: number, value: number, n: number): number {
  const d = ((i - value) % n + n) % n;
  return d > n / 2 ? d - n : d;
}

function wrapIndex(value: number, n: number): number {
  return ((Math.round(value) % n) + n) % n;
}

/**
 * The rotary picker.
 *
 * A porcelain disc most of the way off the bottom of its box, spun the way a
 * rotary phone is spun: the drag is genuinely angular, measured about the hub,
 * so the further from the middle you grab the more leverage you get. What lands
 * under the lens at twelve o'clock is the selection.
 *
 * Everything that moves is written straight to the DOM from one rAF loop rather
 * than through state. Thirty-two transforms a frame through React would be
 * thirty-two reconciliations sixty times a second to animate something the
 * component already knows the answer for; `value` is the only thing the rest of
 * the app needs, and that is what `onChange` reports, once per detent.
 */
export default function EmojiDial({
  emojis,
  labels,
  value,
  onChange,
  onCommit,
  activeEmoji = null,
  label,
  disabled = false,
}: EmojiDialProps) {
  const listId = useId();
  const n = emojis.length;

  const trackRef = useRef<HTMLDivElement>(null);
  const faceRef = useRef<HTMLDivElement>(null);
  const lensRef = useRef<HTMLDivElement>(null);
  const stopRef = useRef<HTMLDivElement>(null);
  const liveRef = useRef<HTMLSpanElement>(null);
  const pipRefs = useRef<(HTMLDivElement | null)[]>([]);
  const optionRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const notchRefs = useRef<(HTMLDivElement | null)[]>([]);

  /**
   * Everything the loop mutates, out of React's way.
   *
   * `index` is a float — the whole point of the control is the positions
   * between two emoji — and it is the only source of truth for where the disc
   * is pointing. The `value` prop is what that float last resolved to.
   */
  const motion = useRef({
    index: 0,
    /** The detent it is heading for. Always a whole number. */
    target: 0,
    /** Where it was at the end of the last frame, for measuring how fast it
     *  is actually moving — see the tick below. */
    lastFrameIndex: 0,
    velocity: 0,
    dragging: false,
    pointerX: 0,
    pointerY: 0,
    travel: 0,
    detent: 0,
    /**
     * Whether the DOM needs laying out again even though nothing is moving.
     *
     * Movement is self-describing — `index !== target`, or a drag in progress —
     * so this only covers the cases where the geometry changed underneath a
     * settled dial: the first frame, a resize, and the jump the `value` effect
     * makes when the choice is changed from outside. See the bail-out at the
     * top of `render`.
     */
    dirty: true,
  });

  // Read through refs so the rAF loop can be started once and never restarted:
  // a loop in a `useEffect` keyed on the callbacks would tear down and rebuild
  // every time a parent re-rendered mid-spin.
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const onCommitRef = useRef(onCommit);
  onCommitRef.current = onCommit;
  const emojisRef = useRef(emojis);
  emojisRef.current = emojis;
  const labelsRef = useRef(labels);
  labelsRef.current = labels;
  const disabledRef = useRef(disabled);
  disabledRef.current = disabled;
  // Through a ref like everything else the loop reads: `play` changes identity
  // whenever the sound preference does, and the loop must not be rebuilt for it.
  const { play } = useSound();
  const playRef = useRef(play);
  playRef.current = play;

  /**
   * The setting, read once a gesture rather than once a frame.
   *
   * `prefersReducedMotion` calls matchMedia, which allocates a MediaQueryList
   * each time — fine at the two places a gesture starts and ends, not fine
   * sixty times a second inside the loop. So the loop reads this cache and the
   * pointer handlers refresh it, which is often enough: nobody changes the
   * setting mid-flick.
   */
  const reducedRef = useRef(false);
  useEffect(() => {
    reducedRef.current = prefersReducedMotion();
  }, []);

  /**
   * The prop, taken as an instruction to turn.
   *
   * Only when the two actually disagree: the common case is `value` changing
   * *because* this dial reported a detent, and re-seating the float on every
   * one of those would throw away the fractional position mid-spin and make the
   * disc stutter against the finger.
   */
  useEffect(() => {
    const target = emojis.indexOf(value);
    if (target < 0) return;
    const m = motion.current;
    if (m.dragging || wrapIndex(m.index, n) === target) return;
    m.index = target;
    m.target = target;
    m.lastFrameIndex = target;
    m.velocity = 0;
    m.detent = target;
    // A jump, not an ease: index and target agree immediately, so the loop
    // would read the dial as settled and never draw the new position.
    m.dirty = true;
  }, [value, emojis, n]);

  /** One frame: settle the disc, report a crossing, then lay everything out. */
  const render = useCallback(() => {
    const track = trackRef.current;
    const face = faceRef.current;
    const lens = lensRef.current;
    const stop = stopRef.current;
    if (!track || !face || !lens || !stop) return;

    const m = motion.current;

    /*
     * Nothing to do: not being dragged, already on its target, and nothing has
     * changed the box underneath it.
     *
     * Without this the loop did a layout read and ~190 style writes every frame
     * for the life of the component, and both composers keep their <dialog>
     * mounted while closed — so at phone widths the feed ran a 60fps layout
     * loop behind two shut sheets from hydration onward, for a control nobody
     * had opened. The subtree is display:none while closed, which bounds what
     * the writes cost, but the main thread never got to idle.
     */
    if (!m.dragging && m.index === m.target && !m.dirty) return;

    if (!m.dragging) {
      const gap = m.target - m.index;
      if (Math.abs(gap) < 0.0008) m.index = m.target;
      else m.index += gap * (reducedRef.current ? 1 : APPROACH);
    }

    // How far it actually moved since the last frame, which is not the same as
    // `velocity`: that is the drag's own figure and reads zero while the dial
    // is easing onto a target. Pressing End travels thirty-one detents under
    // the ease, and against `velocity` every one of them would have buzzed.
    const speed = Math.abs(m.index - m.lastFrameIndex);
    m.lastFrameIndex = m.index;

    const landed = wrapIndex(m.index, n);
    if (landed !== m.detent) {
      m.detent = landed;
      const glyph = emojisRef.current[landed];
      // A detent you can feel, but only once it has slowed enough that each one
      // is a separate event rather than a buzz. `tick` is the app's haptic and
      // already declines under reduced motion — a buzz against the palm is the
      // same class of stimulus the setting is about.
      // A notch you can feel and hear. Both are held to the same speed limit:
      // above it each detent is no longer a separate event, and a hundred
      // clicks a second is a buzz rather than a dial. `play` is a no-op while
      // sound is off, so this is one call either way.
      if (speed < TICK_SPEED_LIMIT) {
        tick(6);
        playRef.current('detent');
      }
      lens.classList.add(styles.lensTick);
      window.setTimeout(() => lens.classList.remove(styles.lensTick), 90);
      if (liveRef.current) liveRef.current.textContent = labelsRef.current[glyph] ?? glyph;
      onChangeRef.current(glyph);
    }

    // One layout read, then only writes — so the frame never forces a
    // synchronous reflow partway through positioning thirty-two chips.
    const width = track.clientWidth;
    const hubX = width / 2;
    const hubY = CROWN + RADIUS;

    face.style.width = face.style.height = `${RADIUS * 2}px`;
    face.style.left = `${hubX - RADIUS}px`;
    face.style.top = `${hubY - RADIUS}px`;
    stop.style.top = `${CROWN + 38}px`;
    lens.style.left = `${hubX - 32}px`;
    lens.style.top = `${CROWN - 32}px`;

    // Laid out for this frame; only a resize or an outside change asks again.
    m.dirty = false;

    for (let i = 0; i < n; i++) {
      const delta = ringDelta(i, m.index, n);
      const away = Math.abs(delta);
      const pip = pipRefs.current[i];
      const notch = notchRefs.current[i];

      if (notch) {
        // The notches run wider than the emoji do. They are what says the rim
        // carries on past the band, and the ones out at the edges are clipped
        // by the wrapper rather than faded out here.
        if (away > 6) {
          notch.style.opacity = '0';
        } else {
          const a = -Math.PI / 2 + delta * STEP;
          notch.style.opacity = String(0.3 * Math.max(0, 1 - away / 6));
          notch.style.transform =
            `translate(${hubX + (RADIUS - NOTCH_INSET) * Math.cos(a)}px,` +
            `${hubY + (RADIUS - NOTCH_INSET) * Math.sin(a)}px)` +
            ` rotate(${(a * 180) / Math.PI + 90}deg)`;
        }
      }

      if (!pip) continue;
      if (away > FADE_TO) {
        pip.style.opacity = '0';
        pip.style.pointerEvents = 'none';
        continue;
      }
      const a = -Math.PI / 2 + delta * STEP;
      pip.style.opacity = String(
        Math.max(0, 1 - Math.max(0, away - FADE_FROM) / (FADE_TO - FADE_FROM)),
      );
      pip.style.transform =
        `translate(${hubX + RADIUS * Math.cos(a)}px,${hubY + RADIUS * Math.sin(a)}px)` +
        ` scale(${FOCUS_SCALE / (1 + away * SCALE_FALLOFF)})`;
      // Under the lens the chip drops its own well so the sky face shows
      // through it, and has to clear the neighbours either side — they are
      // opaque, they overlap it, and at the default paint order their rims
      // would be drawn across the lens.
      const focused = away < 0.5;
      pip.style.zIndex = focused ? '21' : String(10 - Math.round(away));
      pip.classList.toggle(styles.pipFocused, focused);
    }
  }, [n]);

  /**
   * One loop for the life of the component.
   *
   * Still a loop rather than a chain started on demand: a drag has to be picked
   * up on the frame the finger moves, and `render` bails out in a couple of
   * comparisons when there is nothing to do, so an idle dial costs a callback
   * and no layout at all.
   */
  useEffect(() => {
    let frame = 0;
    const loop = () => {
      render();
      frame = requestAnimationFrame(loop);
    };
    frame = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(frame);
  }, [render]);

  /*
   * A settled dial still has to be laid out again when its box changes size,
   * and the loop no longer reads the width every frame to notice. Rotating a
   * phone or opening the keyboard is the case; so is the sheet being shown for
   * the first time, since a display:none subtree measures zero.
   */
  useEffect(() => {
    const track = trackRef.current;
    if (!track || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      motion.current.dirty = true;
    });
    observer.observe(track);
    return () => observer.disconnect();
  }, []);

  /* ------------------------------------------------------------------------
     The spin

     Angular, about the hub, rather than a horizontal drag dressed up as one.
     It is what makes the leverage real: a small flick near the middle of the
     disc nudges one emoji, the same flick out at the rim throws you across the
     palette, because the same distance travelled is a much smaller angle down
     there.
     ------------------------------------------------------------------------ */

  const handlePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (disabledRef.current) return;
    const m = motion.current;
    reducedRef.current = prefersReducedMotion();
    trackRef.current?.setPointerCapture(event.pointerId);
    m.dragging = true;
    m.velocity = 0;
    m.travel = 0;
    m.pointerX = event.clientX;
    m.pointerY = event.clientY;
    event.preventDefault();
  };

  const handlePointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const m = motion.current;
    if (!m.dragging) return;
    const track = trackRef.current;
    if (!track) return;

    const box = track.getBoundingClientRect();
    const hubX = box.left + box.width / 2;
    const hubY = box.top + CROWN + RADIUS;

    const before = Math.atan2(m.pointerY - hubY, m.pointerX - hubX);
    const after = Math.atan2(event.clientY - hubY, event.clientX - hubX);
    let swept = after - before;
    if (swept > Math.PI) swept -= 2 * Math.PI;
    if (swept < -Math.PI) swept += 2 * Math.PI;

    m.travel += Math.abs(event.clientX - m.pointerX) + Math.abs(event.clientY - m.pointerY);
    m.pointerX = event.clientX;
    m.pointerY = event.clientY;

    // Turning the disc clockwise brings the emoji before this one to the top,
    // so the index falls as the angle grows.
    const step = -swept / STEP;
    m.index += step;
    // An exponential average, not the last frame raw: one jittery sample at the
    // moment of release should not decide how far the fling carries.
    m.velocity = m.velocity * 0.6 + step * 0.4;
  };

  const endDrag = () => {
    const m = motion.current;
    if (!m.dragging) return;
    m.dragging = false;

    // Where the flick was heading, rounded to a real detent and then held to
    // MAX_COAST of wherever the finger actually left it. The clamp is what
    // makes the control predictable: however hard it is thrown, the emoji you
    // let go on is at most three away from the one you get.
    const flicked = Math.abs(m.velocity) >= FLICK_MIN;
    const glide = reducedRef.current || !flicked ? 0 : m.velocity * PROJECTION;
    const from = Math.round(m.index);
    m.target = Math.max(from - MAX_COAST, Math.min(from + MAX_COAST, Math.round(m.index + glide)));
    m.velocity = 0;

    // A press that never went anywhere is a press on whatever is under the
    // lens, not a spin that stopped early.
    if (m.travel < TAP_SLOP) commit();
  };

  const commit = () => {
    if (disabledRef.current) return;
    onCommitRef.current?.(emojisRef.current[wrapIndex(motion.current.index, n)]);
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (disabledRef.current) return;
    reducedRef.current = prefersReducedMotion();
    const m = motion.current;
    switch (event.key) {
      case 'ArrowRight':
      case 'ArrowDown':
        m.target = Math.round(m.target) + 1;
        break;
      case 'ArrowLeft':
      case 'ArrowUp':
        m.target = Math.round(m.target) - 1;
        break;
      case 'Home':
        m.target = 0;
        break;
      case 'End':
        m.target = n - 1;
        break;
      case 'Enter':
      case ' ':
        commit();
        break;
      default:
        return;
    }
    m.velocity = 0;
    event.preventDefault();
  };

  /**
   * Which option is marked, for assistive tech.
   *
   * Taken from the `value` prop rather than from the float the loop is turning.
   * That float lives in a ref, so moving it does not re-render — the chips are
   * repositioned by hand every frame precisely so that it doesn't — and an
   * `aria-selected` computed from it would keep whatever it happened to be at
   * the last render React did do. `value` is a prop, `onChange` fires on every
   * detent, so this is both correct and re-rendered exactly when it changes.
   */
  const selected = Math.max(0, emojis.indexOf(value));

  /**
   * Pick an emoji outright, from the button list rather than by spinning.
   *
   * Only `onChange` is needed to move the dial: the effect above watches
   * `value` and snaps the disc to it, so the visual follows the same path it
   * would have taken from a drag. `onCommit` fires too where the caller has
   * one, because a dial that aims and then waits for a second press has no
   * second press here — the button IS the press.
   */
  const pick = (emoji: string) => {
    if (disabled) return;
    onChangeRef.current(emoji);
    onCommitRef.current?.(emoji);
  };

  const optionKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>, index: number) => {
    const move = (to: number) => {
      event.preventDefault();
      const next = ((to % n) + n) % n;
      optionRefs.current[next]?.focus();
      pick(emojis[next]);
    };
    switch (event.key) {
      case 'ArrowRight':
      case 'ArrowDown':
        return move(index + 1);
      case 'ArrowLeft':
      case 'ArrowUp':
        return move(index - 1);
      case 'Home':
        return move(0);
      case 'End':
        return move(n - 1);
      default:
    }
  };

  return (
    <div className={styles.dial}>
      {/*
        The dial, for anyone who can see it and turn it.

        aria-hidden with no tab stop, because the list below is the same choice
        offered properly. This used to be the only control at phone widths: its
        options are divs with no id, no click handler and `pointer-events: none`,
        so a VoiceOver or TalkBack double-tap changed nothing and the emoji could
        not be picked at all without sight. Two controls in the tree for one
        choice is worse than one, so this half is now decoration and the buttons
        carry the semantics.
      */}
      <div
        ref={trackRef}
        id={listId}
        aria-hidden="true"
        tabIndex={-1}
        className={styles.track}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onKeyDown={handleKeyDown}
      >
        <div ref={faceRef} className={styles.face} aria-hidden="true" />
        {emojis.map((emoji, i) => (
          <div
            key={`notch-${emoji}`}
            aria-hidden="true"
            className={styles.notch}
            ref={(el) => {
              notchRefs.current[i] = el;
            }}
          />
        ))}
        <div ref={stopRef} className={styles.stop} aria-hidden="true" />
        <div ref={lensRef} className={styles.lens} aria-hidden="true" />
        {emojis.map((emoji, i) => (
          <div
            key={emoji}
            className={`${styles.pip} ${emoji === activeEmoji ? styles.pipActive : ''}`}
            ref={(el) => {
              pipRefs.current[i] = el;
            }}
          >
            {emoji}
          </div>
        ))}
      </div>

      {/*
        The same choice as a plain list of buttons.

        Off-canvas until something inside it takes focus, at which point it
        becomes an ordinary grid — so a screen reader can reach and press any
        emoji, and a keyboard lands on a control it can see rather than driving
        a dial it cannot. Roving tabindex, as the composers' own grids use, so
        the group is one tab stop and the arrows move within it.
      */}
      <div
        className={styles.options}
        role="listbox"
        aria-label={label}
        aria-disabled={disabled || undefined}
      >
        {emojis.map((emoji, i) => (
          <button
            key={`option-${emoji}`}
            ref={(el) => {
              optionRefs.current[i] = el;
            }}
            type="button"
            role="option"
            aria-selected={i === selected}
            aria-label={labels[emoji] ?? emoji}
            tabIndex={i === selected ? 0 : -1}
            disabled={disabled}
            className={styles.option}
            onClick={() => pick(emoji)}
            onKeyDown={(event) => optionKeyDown(event, i)}
          >
            <span aria-hidden="true">{emoji}</span>
          </button>
        ))}
      </div>

      {/* The name of what is under the lens. Polite rather than assertive: a
          spin crosses a dozen of these and an assertive region would interrupt
          itself the whole way down. */}
      <span ref={liveRef} role="status" aria-live="polite" className={styles.visuallyHidden} />
    </div>
  );
}
