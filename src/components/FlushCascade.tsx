'use client';

import React, { useEffect, useRef, useState } from 'react';
import styles from './FlushCascade.module.css';
import { prefersReducedMotion } from '@/lib/motion';

/**
 * The water that goes over the screen when a flush lands.
 *
 * A sheet of water enters from the top, sweeps down over the whole page, and
 * leaves off the bottom, dragging rivulets behind it and leaving a few drops
 * clinging to the glass. It is the footer waterline's surface — the same summed
 * sines, the same tokens — turned on its side and given somewhere to go.
 *
 * The page is legible through it the whole way. This is the app's loudest
 * moment and it still lasts 1.5 seconds, so it tints rather than covers:
 * anything that hid the feed outright would be a splash screen, and a splash
 * screen after every post is a tax on the thing people came here to do.
 *
 * Mounted only while it runs. At rest this component renders null, so there is
 * no canvas, no context and no layer on any of the pages where nobody is
 * posting — which is most of them, most of the time.
 *
 * Nothing happens under prefers-reduced-motion. A full-screen sweep is the
 * single most vestibular thing in the app; there is no reduced version of it
 * worth having, and the flush has already been confirmed by the button, the
 * bubbles and the row appearing in the feed.
 */

/** The whole thing, start to finish. Matched to the flush sound's 1.6s. */
const DURATION = 1500;

/** How far past the viewport each edge travels, so neither is ever visible
 *  parked at an edge. */
const OVERSHOOT = 90;

/** Vertical streaks running ahead of the front. */
const RIVULETS = 9;

/** Drops left behind on the glass. */
const DROPS = 14;

interface Streak {
  /** Horizontal position, 0..1 of the width. */
  x: number;
  /** Length in pixels. */
  len: number;
  width: number;
}

interface Drop {
  x: number;
  /** Where it is left, 0..1 of the height. */
  y: number;
  r: number;
  /** How far it slides before it goes. */
  slide: number;
}

export default function FlushCascade({ runId }: { runId: number }) {
  const [active, setActive] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const raf = useRef(0);

  // Fixed per run so the water is not a different shape every frame. Seeded
  // once when a run starts rather than at module scope, so two flushes in a
  // session do not produce identical water.
  const streaks = useRef<Streak[]>([]);
  const drops = useRef<Drop[]>([]);

  useEffect(() => {
    if (runId === 0) return;
    if (prefersReducedMotion()) return;

    streaks.current = Array.from({ length: RIVULETS }, () => ({
      x: Math.random(),
      len: 40 + Math.random() * 130,
      width: 5 + Math.random() * 16,
    }));
    drops.current = Array.from({ length: DROPS }, () => ({
      x: Math.random(),
      y: Math.random(),
      r: 2 + Math.random() * 5,
      slide: 10 + Math.random() * 40,
    }));

    setActive(true);
  }, [runId]);

  useEffect(() => {
    if (!active) return;

    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) {
      setActive(false);
      return;
    }

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const W = window.innerWidth;
    const H = window.innerHeight;
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const read = (name: string, fallback: string) => {
      const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
      return v || fallback;
    };
    const top = read('--waterline-top', 'rgba(91, 173, 240, 0.42)');
    const deep = read('--waterline-deep', 'rgba(62, 144, 210, 0.26)');
    const crest = read('--waterline-crest', 'rgba(255, 255, 255, 0.6)');

    const start = performance.now();

    /** Accelerating, because water falls. */
    const easeIn = (v: number) => v * v;

    /** One edge of the sheet: two sines that never line up, as in the footer. */
    const edgeAt = (x: number, base: number, amp: number, phase: number) =>
      base +
      Math.sin(x * 0.016 + phase) * amp +
      Math.sin(x * 0.037 - phase * 1.4) * amp * 0.4;

    const frame = (now: number) => {
      const p = Math.min(1, (now - start) / DURATION);
      ctx.clearRect(0, 0, W, H);

      // The front runs first; the back leaves after it. Both finish past the
      // bottom edge, so the screen is clear at the end whatever the easing did.
      const leadP = Math.min(1, p / 0.55);
      const tailP = Math.max(0, (p - 0.28) / 0.72);
      const lead = -OVERSHOOT + easeIn(leadP) * (H + OVERSHOOT * 2);
      const tail = -OVERSHOOT * 1.6 + easeIn(tailP) * (H + OVERSHOOT * 2.6);

      const phase = p * 9;
      const step = W / 60;

      // Rivulets first: they run ahead of the front, so the body paints over
      // where they meet it and the join never shows.
      ctx.fillStyle = deep;
      for (const s of streaks.current) {
        const x = s.x * W;
        const y0 = edgeAt(x, lead, 12, phase);
        const grad = ctx.createLinearGradient(0, y0, 0, y0 + s.len);
        grad.addColorStop(0, top);
        grad.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.roundRect(x - s.width / 2, y0, s.width, s.len, s.width / 2);
        ctx.fill();
      }

      // The body of the sheet.
      const body = ctx.createLinearGradient(0, tail, 0, lead);
      body.addColorStop(0, deep);
      body.addColorStop(1, top);
      ctx.beginPath();
      ctx.moveTo(0, edgeAt(0, tail, 8, -phase));
      for (let x = 0; x <= W; x += step) ctx.lineTo(x, edgeAt(x, tail, 8, -phase));
      for (let x = W; x >= 0; x -= step) ctx.lineTo(x, edgeAt(x, lead, 12, phase));
      ctx.closePath();
      ctx.fillStyle = body;
      ctx.fill();

      // Foam on the front edge only. The back of a sheet of water running off
      // glass has no crest — it has drips, which is what the drops below are.
      ctx.beginPath();
      for (let x = 0; x <= W; x += step) {
        const y = edgeAt(x, lead, 12, phase);
        if (x === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.strokeStyle = crest;
      ctx.lineWidth = 2.5;
      ctx.stroke();

      // What the sheet leaves behind: drops on the glass, sliding a little and
      // fading once the back edge has passed them.
      ctx.fillStyle = top;
      for (const d of drops.current) {
        const y = d.y * H;
        if (tail < y) continue; // the sheet has not passed this one yet
        const since = Math.min(1, (tail - y) / 260);
        ctx.globalAlpha = 1 - since;
        ctx.beginPath();
        ctx.arc(d.x * W, y + since * d.slide, d.r, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;

      if (p < 1) {
        raf.current = requestAnimationFrame(frame);
      } else {
        raf.current = 0;
        setActive(false);
      }
    };

    raf.current = requestAnimationFrame(frame);

    return () => {
      if (raf.current) cancelAnimationFrame(raf.current);
      raf.current = 0;
    };
  }, [active]);

  if (!active) return null;

  return <canvas ref={canvasRef} className={styles.cascade} aria-hidden="true" />;
}
