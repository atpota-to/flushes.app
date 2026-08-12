'use client';

import React, { useCallback, useEffect, useRef } from 'react';
import styles from './Waterline.module.css';
import { prefersReducedMotion } from '@/lib/motion';

/**
 * The waterline the whole page sits in.
 *
 * A surface across the viewport, fixed behind everything, with the page
 * floating above it. At the top of a page it rests low — a band of water and a
 * bright line across the bottom sixth of the screen — and it rises as you
 * scroll, so reaching the end of a feed means having sunk into it.
 *
 * It used to be a strip inside the footer, visible only if you got that far.
 * This is the same surface with the same maths; what changed is that it is now
 * part of the ground rather than part of the footer, so the page always has a
 * waterline in it.
 *
 * WHY IT IS THIS FAINT — the important constraint, and not a matter of taste.
 *
 * The layer sits at z-index -1, so every card, sheet and panel in the app is
 * painted over it and none of their text is ever on water. What IS on water is
 * the handful of things that sit directly on the page ground, and that list was
 * measured rather than guessed:
 *
 *   --ink    28px  page headings          8.5:1 dry
 *   --ink-2  16px  subtitles              6.9:1 dry
 *   --ink-3  12px  the footer credit      4.59:1 dry
 *   --sky-text 12px the footer links      4.51:1 dry
 *
 * The last two are the problem: both are 12px, both need 4.5:1, and both are
 * already sitting on it. Tinting the ground at all takes them under. There is
 * no alpha that saves them — even 3% puts --ink-3 at 4.47:1 — so the two 12px
 * colours in the footer step up one notch each (see SiteFooter.module.css) and
 * the water is held at a strength the rest of the list survives. At the token
 * values in globals.css the ground goes to L 0.75, which leaves --ink at
 * 6.5:1, --ink-2 at 5.3:1 and the stepped-up footer pair at 5.3:1 and 6.0:1.
 *
 * Dark mode has room to spare — the water lightens a near-black ground, and
 * the worst pair there is 5.1:1 — so the same tokens serve both.
 *
 * The line, not the wash, is what you actually see. The crest is a bright 2px
 * stroke and the body under it is a tint; that is deliberate, because a wash
 * heavy enough to read on its own is a wash heavy enough to break the text
 * above it.
 */

/** Horizontal resolution. Enough for a smooth crest at any width this ships at. */
const COLUMNS = 90;

/** A ripple is dropped when the pointer has moved at least this far since the
 *  last one. Without it a slow drag across the page drops one per frame. */
const MIN_POINTER_STEP = 13;

/** Beyond this the oldest is dropped. Each one costs a term per column. */
const MAX_RIPPLES = 16;

/** How hard a passing pointer and a press hit the surface, in pixels of
 *  displacement. Both were about a third of this and barely read against the
 *  swell they had to compete with. */
const DRAG_AMP = 10;
const PRESS_AMP = 26;

/** A ripple's amplitude falls to this share of itself each second. Slower than
 *  it was, so a wake persists long enough to be seen crossing the surface
 *  rather than dying under the pointer that made it. */
const RIPPLE_DECAY_PER_S = 0.28;

/** How far above the surface still counts as touching it. Physically nothing,
 *  but the water sits low on an unscrolled page and a control that only answers
 *  once you are inside it reads as not answering at all. */
const REACH_ABOVE = 70;

/** Where the surface rests at the top of a page, as a fraction of the viewport
 *  height measured up from the bottom. */
const REST_LEVEL = 0.15;

/** How much further it rises by the bottom of the document. 0.15 -> 0.50. */
const RISE = 0.35;

/**
 * The level's spring, and this is the parallax.
 *
 * The layer is fixed, so it already does not travel with the page; giving the
 * LEVEL its own motion on top of that is what makes the water read as a body of
 * liquid finding its own line rather than as a value wired to the scrollbar.
 *
 * A spring rather than the exponential ease this started as, for two reasons.
 * An exponential closes a fixed share of the gap per frame, so it is fastest at
 * the moment the target moves and then creeps — the shape of a value being
 * corrected, not of something with mass. And being per-frame it was tied to the
 * frame rate, so it eased at two speeds depending on what else the page was
 * doing.
 *
 * Slightly under-damped on purpose. zeta below 1 lets the surface overshoot a
 * little and settle back, which is what water does when it moves and the one
 * thing an ease can never look like. The overshoot is safe: every ground-level
 * colour clears AA at any level (see the note above), so there is no height the
 * surface must not reach.
 */
const OMEGA = 8.5;
const ZETA = 0.7;

/** Wave heights, in pixels. */
const SWELL = 7;
const CHOP = 3.5;

/**
 * Idle frame interval, in milliseconds.
 *
 * This layer is on screen on every page for the whole visit, so the loop never
 * gets to stop, and the idle swell is slow enough that thirty frames a second
 * is indistinguishable from sixty. But the level moving and a ripple crossing
 * are NOT slow, and capping those at thirty is what made the water look
 * stepped while scrolling. So the rate is adaptive: every frame the display
 * offers while anything is actually happening, and half that when the surface
 * is only breathing.
 */
const IDLE_FRAME_MS = 1000 / 30;

/** Below this the level counts as arrived and the loop may idle again. */
const SETTLED = 0.0012;

/** Longest step the spring is integrated over. A tab restored after a minute
 *  reports an enormous delta, and one huge step would fling the surface. */
const MAX_DT = 1 / 30;

interface Ripple {
  /** Where it was dropped, in CSS pixels from the left edge. */
  x: number;
  /** Seconds since it landed. */
  age: number;
  /** Height in pixels, decaying every frame. */
  amp: number;
}

export default function Waterline() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const ripples = useRef<Ripple[]>([]);
  const running = useRef(false);
  const raf = useRef(0);
  const t = useRef(0);
  const lastFrame = useRef(0);
  const lastDropX = useRef(-999);

  /** Where the surface is now, where the scroll says it should be, and how
   *  fast it is travelling. All as a fraction of the viewport height measured
   *  up from the bottom. */
  const level = useRef(REST_LEVEL);
  const targetLevel = useRef(REST_LEVEL);
  const levelVelocity = useRef(0);

  /**
   * The three colours the surface is painted in, read once per theme.
   *
   * They were read inside `draw`, so each frame did three
   * `getComputedStyle(document.documentElement)` calls — and this canvas is
   * `position: fixed`, on every page, running whenever the tab is visible.
   * Measured at 66 forced style recalculations a second on an idle page, for
   * three values that only change when the theme does.
   *
   * Null means "ask again". `paint()` fills it on the next frame, which is at
   * most 33ms away.
   */
  const paint = useRef<{ top: string; deep: string; crest: string } | null>(null);

  const readPaint = useCallback(() => {
    if (paint.current) return paint.current;
    // One call for all three, rather than one each.
    const style =
      typeof window === 'undefined' ? null : getComputedStyle(document.documentElement);
    const read = (name: string, fallback: string) =>
      style?.getPropertyValue(name).trim() || fallback;
    paint.current = {
      top: read('--waterline-top', 'rgba(91, 173, 240, 0.17)'),
      deep: read('--waterline-deep', 'rgba(62, 144, 210, 0.11)'),
      crest: read('--waterline-crest', 'rgba(255, 255, 255, 0.55)'),
    };
    return paint.current;
  }, []);

  /** Scroll progress through the document, 0 at the top and 1 at the bottom. */
  const readScroll = useCallback(() => {
    const doc = document.documentElement;
    const max = doc.scrollHeight - window.innerHeight;
    // A page shorter than the viewport has no progress to report, and dividing
    // by zero would put the water at NaN and blank the canvas.
    const p = max > 8 ? Math.min(1, Math.max(0, window.scrollY / max)) : 0;
    targetLevel.current = REST_LEVEL + p * RISE;
  }, []);

  const draw = useCallback(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;

    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    if (w === 0 || h === 0) return;

    ctx.clearRect(0, 0, w, h);

    const base = h * (1 - level.current);

    const heightAt = (x: number) => {
      let y = base;
      // Two sines of unrelated period and opposite drift. One alone reads as a
      // pulsing ribbon; two that never line up read as a surface.
      y += Math.sin(x * 0.014 + t.current * 0.9) * SWELL;
      y += Math.sin(x * 0.031 - t.current * 1.5) * CHOP;
      for (const r of ripples.current) {
        const d = Math.abs(x - r.x);
        const reach = r.age * 260;
        if (d < reach && reach > 0) {
          const falloff = 1 - d / reach;
          y -= Math.sin(d / 22 - r.age * 9) * r.amp * falloff * falloff;
        }
      }
      return y;
    };

    const step = w / COLUMNS;

    // Resolved once per column and reused by both passes. The fill and the
    // stroke trace the same line, and every ripple alive costs a sine per
    // column — so evaluating it twice was paying for the whole surface twice.
    const ys = new Array<number>(COLUMNS + 1);
    for (let i = 0; i <= COLUMNS; i += 1) ys[i] = heightAt(i * step);

    const colours = readPaint();

    const fill = ctx.createLinearGradient(0, base - 20, 0, h);
    fill.addColorStop(0, colours.top);
    fill.addColorStop(1, colours.deep);

    ctx.beginPath();
    ctx.moveTo(0, h);
    for (let i = 0; i <= COLUMNS; i += 1) ctx.lineTo(i * step, ys[i]);
    ctx.lineTo(w, h);
    ctx.closePath();
    ctx.fillStyle = fill;
    ctx.fill();

    // The line, which is the part anybody actually sees. See the note at the
    // top for why the body under it has to stay a tint.
    ctx.beginPath();
    for (let i = 0; i <= COLUMNS; i += 1) {
      if (i === 0) ctx.moveTo(0, ys[0]);
      else ctx.lineTo(i * step, ys[i]);
    }
    ctx.strokeStyle = colours.crest;
    ctx.lineWidth = 2;
    ctx.stroke();
  }, [readPaint]);

  const size = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const rect = canvas.getBoundingClientRect();
    canvas.width = Math.max(1, Math.round(rect.width * dpr));
    canvas.height = Math.max(1, Math.round(rect.height * dpr));
    canvas.getContext('2d')?.setTransform(dpr, 0, 0, dpr, 0, 0);
  }, []);

  const loop = useCallback(
    (now: number) => {
      if (!running.current) return;
      raf.current = requestAnimationFrame(loop);

      // Anything moving beyond the idle swell earns every frame the display
      // offers; a surface that is only breathing does not.
      const busy =
        ripples.current.length > 0 ||
        Math.abs(targetLevel.current - level.current) > SETTLED ||
        Math.abs(levelVelocity.current) > SETTLED;

      const elapsed = now - lastFrame.current;
      if (!busy && elapsed < IDLE_FRAME_MS) return;

      // Real elapsed time, so the spring runs at one speed whatever the frame
      // rate turns out to be.
      const dt = Math.min(MAX_DT, elapsed / 1000);
      lastFrame.current = now;
      t.current += dt;

      // Semi-implicit Euler on a damped spring. Stable at these constants for
      // any dt the clamp above allows.
      const accel =
        -2 * ZETA * OMEGA * levelVelocity.current -
        OMEGA * OMEGA * (level.current - targetLevel.current);
      levelVelocity.current += accel * dt;
      level.current += levelVelocity.current * dt;

      const keep = Math.pow(RIPPLE_DECAY_PER_S, dt);
      for (let i = ripples.current.length - 1; i >= 0; i -= 1) {
        const r = ripples.current[i];
        r.age += dt;
        r.amp *= keep;
        if (r.amp < 0.4) ripples.current.splice(i, 1);
      }
      draw();
    },
    [draw],
  );

  /*
   * Drop the cached colours whenever the theme could have changed.
   *
   * Two triggers, because the theme has two: `ThemeProvider` writes
   * `data-theme` on <html> when somebody picks one, and with no explicit choice
   * the palette follows `prefers-color-scheme`. Missing either would leave the
   * water painted in the outgoing theme until something else forced a reread.
   */
  useEffect(() => {
    const invalidate = () => {
      paint.current = null;
    };

    const observer = new MutationObserver(invalidate);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme'],
    });

    const scheme = window.matchMedia('(prefers-color-scheme: dark)');
    scheme.addEventListener('change', invalidate);

    return () => {
      observer.disconnect();
      scheme.removeEventListener('change', invalidate);
    };
  }, []);

  const start = useCallback(() => {
    if (running.current || prefersReducedMotion()) return;
    running.current = true;
    raf.current = requestAnimationFrame(loop);
  }, [loop]);

  const stop = useCallback(() => {
    running.current = false;
    if (raf.current) cancelAnimationFrame(raf.current);
    raf.current = 0;
  }, []);

  useEffect(() => {
    size();
    readScroll();
    // Under reduced motion nothing ever runs, so the resting level is the only
    // one there will be; start there rather than easing from it.
    level.current = prefersReducedMotion() ? REST_LEVEL : targetLevel.current;
    levelVelocity.current = 0;
    draw();

    const onResize = () => {
      size();
      readScroll();
      draw();
    };

    const onScroll = () => {
      readScroll();
      // Scroll-linked movement is a vestibular trigger, so under this setting
      // the level simply does not follow the page. The waterline is still
      // there; it just stays where it rests.
      if (prefersReducedMotion()) return;
      // The loop does the easing. Nothing to draw here — this only moves the
      // target, which is what keeps a fast scroll from being a fast redraw.
      if (!running.current) start();
    };

    const onVisibility = () => {
      if (document.visibilityState === 'hidden') stop();
      else start();
    };

    window.addEventListener('resize', onResize);
    window.addEventListener('scroll', onScroll, { passive: true });
    document.addEventListener('visibilitychange', onVisibility);

    /** Drops one ripple, if the pointer is anywhere near the water. */
    const stir = (clientX: number, clientY: number, amp: number) => {
      if (prefersReducedMotion()) return;
      const canvas = canvasRef.current;
      if (!canvas) return;
      // Near enough counts. Waving across the masthead should still not
      // disturb water at the other end of the screen.
      if (clientY < canvas.clientHeight * (1 - level.current) - REACH_ABOVE) return;
      ripples.current.push({ x: clientX, age: 0.02, amp });
      if (ripples.current.length > MAX_RIPPLES) ripples.current.shift();
      if (!running.current) start();
    };

    // Touch included, which it was not before. A finger only sends pointermove
    // while it is actually down, so on a phone this is exactly the gesture that
    // should disturb water — a drag across it — and never an idle hover, which
    // a touch screen does not have.
    const onPointerMove = (event: PointerEvent) => {
      if (Math.abs(event.clientX - lastDropX.current) < MIN_POINTER_STEP) return;
      lastDropX.current = event.clientX;
      stir(event.clientX, event.clientY, DRAG_AMP);
    };
    const onPointerDown = (event: PointerEvent) => {
      lastDropX.current = event.clientX;
      stir(event.clientX, event.clientY, PRESS_AMP);
    };
    window.addEventListener('pointermove', onPointerMove, { passive: true });
    window.addEventListener('pointerdown', onPointerDown, { passive: true });

    if (document.visibilityState === 'visible') start();

    return () => {
      window.removeEventListener('resize', onResize);
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('visibilitychange', onVisibility);
      stop();
    };
  }, [draw, readScroll, size, start, stop]);

  return <canvas ref={canvasRef} className={styles.waterline} aria-hidden="true" />;
}
