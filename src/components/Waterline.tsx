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
const MIN_POINTER_STEP = 22;

/** Beyond this the oldest is dropped. Each one costs a term per column. */
const MAX_RIPPLES = 10;

/** Where the surface rests at the top of a page, as a fraction of the viewport
 *  height measured up from the bottom. */
const REST_LEVEL = 0.15;

/** How much further it rises by the bottom of the document. 0.15 -> 0.50. */
const RISE = 0.35;

/**
 * Share of the gap to the scroll-derived level closed each frame.
 *
 * This is the parallax. The layer is fixed, so it already does not travel with
 * the page; easing the LEVEL toward its target on top of that is what makes the
 * water read as a body of liquid finding its own line rather than as a value
 * wired to the scrollbar. Low enough to lag visibly on a flick, high enough to
 * have settled by the time anybody stops to look.
 */
const APPROACH = 0.06;

/** Wave heights, in pixels. */
const SWELL = 7;
const CHOP = 3.5;

/**
 * Frame interval, in milliseconds.
 *
 * Unlike the footer strip this replaces, this layer is on screen on every page
 * for the whole visit, so the loop never gets to stop. The swell is slow enough
 * that thirty frames a second is indistinguishable from sixty, and it halves
 * what the effect costs a battery. Ripples are the fastest thing here and they
 * still read cleanly at this rate.
 */
const FRAME_MS = 1000 / 30;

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

  /** Where the surface is now, and where the scroll says it should be. Both as
   *  a fraction of the viewport height measured up from the bottom. */
  const level = useRef(REST_LEVEL);
  const targetLevel = useRef(REST_LEVEL);

  const readVar = useCallback((name: string, fallback: string) => {
    if (typeof window === 'undefined') return fallback;
    const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
    return v || fallback;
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

    const fill = ctx.createLinearGradient(0, base - 20, 0, h);
    fill.addColorStop(0, readVar('--waterline-top', 'rgba(91, 173, 240, 0.17)'));
    fill.addColorStop(1, readVar('--waterline-deep', 'rgba(62, 144, 210, 0.11)'));

    ctx.beginPath();
    ctx.moveTo(0, h);
    for (let i = 0; i <= COLUMNS; i += 1) ctx.lineTo(i * step, heightAt(i * step));
    ctx.lineTo(w, h);
    ctx.closePath();
    ctx.fillStyle = fill;
    ctx.fill();

    // The line, which is the part anybody actually sees. See the note at the
    // top for why the body under it has to stay a tint.
    ctx.beginPath();
    for (let i = 0; i <= COLUMNS; i += 1) {
      const x = i * step;
      const y = heightAt(x);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.strokeStyle = readVar('--waterline-crest', 'rgba(255, 255, 255, 0.55)');
    ctx.lineWidth = 2;
    ctx.stroke();
  }, [readVar]);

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

      // Frame limiter. rAF still fires at the display's rate; this decides
      // whether the frame is worth painting.
      if (now - lastFrame.current < FRAME_MS) return;
      lastFrame.current = now;

      t.current += FRAME_MS / 1000;
      level.current += (targetLevel.current - level.current) * APPROACH;

      for (let i = ripples.current.length - 1; i >= 0; i -= 1) {
        const r = ripples.current[i];
        r.age += FRAME_MS / 1000;
        r.amp *= 0.945;
        if (r.amp < 0.4) ripples.current.splice(i, 1);
      }
      draw();
    },
    [draw],
  );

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

    const onPointerMove = (event: PointerEvent) => {
      if (event.pointerType === 'touch') return;
      if (prefersReducedMotion()) return;
      const canvas = canvasRef.current;
      if (!canvas) return;
      const h = canvas.clientHeight;
      // Only below the surface. Waving a pointer across the masthead should not
      // disturb water that is nowhere near it.
      if (event.clientY < h * (1 - level.current) - 20) return;
      if (Math.abs(event.clientX - lastDropX.current) < MIN_POINTER_STEP) return;
      lastDropX.current = event.clientX;
      ripples.current.push({ x: event.clientX, age: 0.02, amp: 4 });
      if (ripples.current.length > MAX_RIPPLES) ripples.current.shift();
    };
    window.addEventListener('pointermove', onPointerMove, { passive: true });

    if (document.visibilityState === 'visible') start();

    return () => {
      window.removeEventListener('resize', onResize);
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('pointermove', onPointerMove);
      document.removeEventListener('visibilitychange', onVisibility);
      stop();
    };
  }, [draw, readScroll, size, start, stop]);

  return <canvas ref={canvasRef} className={styles.waterline} aria-hidden="true" />;
}
