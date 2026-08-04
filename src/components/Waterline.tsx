'use client';

import React, { useCallback, useEffect, useRef } from 'react';
import styles from './Waterline.module.css';
import { prefersReducedMotion } from '@/lib/motion';

/**
 * The waterline at the bottom of every page.
 *
 * The page ground is already water-coloured; this is the one place it is
 * allowed to behave like water. It sits under the footer credit, below
 * everything anybody came here to read, and it answers a pointer passing over
 * it with a ripple.
 *
 * Canvas rather than SVG or CSS. The surface is two summed sines plus however
 * many ripples are alive, resolved per column per frame — that is a value
 * computed from a formula, not a shape being tweened, and neither a path with
 * animated `d` nor a stack of transformed divs can express it without becoming
 * an approximation of it.
 *
 * Cheap on purpose, because this runs on every page:
 *
 *   - ~90 columns regardless of width, not one per pixel.
 *   - The loop is not started until the strip is on screen, and it is stopped
 *     the moment it leaves. The footer is below the fold on most pages, so on a
 *     feed nobody scrolls to the bottom of this never runs at all.
 *   - Stopped again when the tab is hidden. An IntersectionObserver alone does
 *     not fire for a backgrounded tab, and rAF throttles rather than stopping.
 *   - Nothing runs under prefers-reduced-motion: one still frame is painted so
 *     the strip is not a blank band, and the loop is never entered.
 *
 * The canvas takes no pointer events. Its own parent listens instead, so the
 * Donate link sitting over it keeps every pixel of its target — a canvas that
 * swallowed clicks down here would be a decoration eating a control.
 */

/** Horizontal resolution. Enough for a smooth crest at any width this ships at. */
const COLUMNS = 90;

/** A ripple is dropped when the pointer has moved at least this far since the
 *  last one. Without it a slow drag across the strip drops one per frame. */
const MIN_POINTER_STEP = 14;

/** Beyond this the oldest is dropped. Each one costs a term per column. */
const MAX_RIPPLES = 12;

/**
 * Where the surface rests, as a fraction of the strip's height from its top.
 *
 * Low, and that is a contrast requirement rather than a look. The credit line
 * above is --ink-3, which is 4.59:1 on the dry ground and 3.45:1 through the
 * water — so the water has to stay in the band the footer reserves for it
 * rather than passing behind the words. With the amplitudes below, the surface
 * never rises more than ~42px off the bottom, inside a 44px band.
 */
const REST_LEVEL = 0.62;

/** Wave heights, in pixels. Their sum plus the ripple cap is what has to stay
 *  inside the band. */
const SWELL = 6;
const CHOP = 3;

interface Ripple {
  /** Where it was dropped, in CSS pixels from the left edge. */
  x: number;
  /** Seconds since it landed. */
  age: number;
  /** Height in pixels, decaying every frame. */
  amp: number;
}

export default function Waterline() {
  const hostRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const ripples = useRef<Ripple[]>([]);
  const running = useRef(false);
  const raf = useRef(0);
  const t = useRef(0);
  const lastDropX = useRef(-999);
  /** Whether the strip is on screen. Read by the visibility handler, which has
   *  to know whether coming back to the tab should restart anything. */
  const visible = useRef(false);

  /** Reads a colour off the document so the strip themes with everything else. */
  const readVar = useCallback((name: string, fallback: string) => {
    if (typeof window === 'undefined') return fallback;
    const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
    return v || fallback;
  }, []);

  const draw = useCallback(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;

    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    if (w === 0 || h === 0) return;

    ctx.clearRect(0, 0, w, h);

    // The top of the water; everything above it is page.
    const base = h * REST_LEVEL;

    const heightAt = (x: number) => {
      let y = base;
      // Two sines of unrelated period and opposite drift. One alone reads as a
      // pulsing ribbon; two that never line up read as a surface.
      y += Math.sin(x * 0.014 + t.current * 0.9) * SWELL;
      y += Math.sin(x * 0.031 - t.current * 1.5) * CHOP;
      for (const r of ripples.current) {
        const d = Math.abs(x - r.x);
        // Spreading outward at ~260px/s, and only affecting what it has
        // reached — a ripple that moved the whole surface at once would be a
        // pulse rather than something travelling.
        const reach = r.age * 260;
        if (d < reach && reach > 0) {
          const falloff = 1 - d / reach;
          y -= Math.sin(d / 22 - r.age * 9) * r.amp * falloff * falloff;
        }
      }
      return y;
    };

    const step = w / COLUMNS;

    const fill = ctx.createLinearGradient(0, base - 14, 0, h);
    fill.addColorStop(0, readVar('--waterline-top', 'rgba(91, 173, 240, 0.42)'));
    fill.addColorStop(1, readVar('--waterline-deep', 'rgba(62, 144, 210, 0.30)'));

    ctx.beginPath();
    ctx.moveTo(0, h);
    for (let i = 0; i <= COLUMNS; i += 1) {
      const x = i * step;
      ctx.lineTo(x, heightAt(x));
    }
    ctx.lineTo(w, h);
    ctx.closePath();
    ctx.fillStyle = fill;
    ctx.fill();

    // The crest, so the top edge reads as a surface rather than as the top of a
    // filled shape.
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
    const ctx = canvas.getContext('2d');
    // Draw in CSS pixels; the transform absorbs the device ratio.
    ctx?.setTransform(dpr, 0, 0, dpr, 0, 0);
  }, []);

  const loop = useCallback(() => {
    if (!running.current) return;
    t.current += 1 / 60;
    for (let i = ripples.current.length - 1; i >= 0; i -= 1) {
      const r = ripples.current[i];
      r.age += 1 / 60;
      r.amp *= 0.972;
      if (r.amp < 0.4) ripples.current.splice(i, 1);
    }
    draw();
    raf.current = requestAnimationFrame(loop);
  }, [draw]);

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
    draw();

    const onResize = () => {
      size();
      draw();
    };
    window.addEventListener('resize', onResize);

    const onVisibility = () => {
      if (document.visibilityState === 'hidden') stop();
      else if (visible.current) start();
    };
    document.addEventListener('visibilitychange', onVisibility);

    const io = new IntersectionObserver(
      (list) => {
        for (const e of list) {
          visible.current = e.isIntersecting;
          if (e.isIntersecting && document.visibilityState === 'visible') start();
          else stop();
        }
      },
      { threshold: 0 },
    );
    if (canvasRef.current) io.observe(canvasRef.current);

    return () => {
      window.removeEventListener('resize', onResize);
      document.removeEventListener('visibilitychange', onVisibility);
      io.disconnect();
      stop();
    };
  }, [draw, size, start, stop]);

  const stir = (clientX: number, amp: number) => {
    if (prefersReducedMotion()) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    ripples.current.push({ x: clientX - rect.left, age: 0.02, amp });
    if (ripples.current.length > MAX_RIPPLES) ripples.current.shift();
  };

  return (
    <div
      ref={hostRef}
      className={styles.host}
      // On the host rather than the canvas: the canvas is pointer-events: none
      // so the credit and the Donate link over it keep their full targets, and
      // these still fire because the host is their common ancestor.
      onPointerMove={(event) => {
        if (Math.abs(event.clientX - lastDropX.current) < MIN_POINTER_STEP) return;
        lastDropX.current = event.clientX;
        stir(event.clientX, 5);
      }}
      onPointerDown={(event) => stir(event.clientX, 18)}
      aria-hidden="true"
    >
      <canvas ref={canvasRef} className={styles.canvas} />
    </div>
  );
}
