/**
 * How far an emoji glyph has to move to sit in the middle of its round well.
 *
 * Every coloured disc in this app centres an emoji, and CSS centres the *line
 * box*, not the picture inside it. Where the picture lands within that line box
 * is a property of the emoji font: its ascent and descent decide where the
 * baseline falls, and its artwork decides how much ink sits either side of it.
 * Those differ per platform — Apple Color Emoji, Noto Color Emoji and Segoe UI
 * Emoji all disagree — so any single hand-tuned constant is right on one device
 * and wrong on the rest. This measures the actual font on the actual device
 * instead.
 *
 * Two measurements, combined:
 *
 *   1. Where the baseline sits inside the well. Read from the DOM with a
 *      zero-sized inline-block sharing the glyph's line box — an inline-block's
 *      bottom edge *is* the baseline it sits on.
 *   2. How much ink the glyph puts above and below that baseline. Read from a
 *      canvas, because the ink bounding box is not something the DOM exposes.
 *
 * The two give the ink's centre; the gap between that and the well's centre is
 * the correction, in em, positive when the glyph sits too low.
 *
 * Measured on Chromium/Noto this returns about -0.004em — that font needs
 * essentially no help, and the 0.1em the stylesheet used to hard-code was
 * lifting every glyph roughly 1.7px too far.
 */

export const EMOJI_LIFT_STORAGE_KEY = 'flushes-emoji-lift';

/** A correction bigger than this is a broken measurement, not a font. */
const CLAMP_EM = 0.15;

/** Big enough that a bitmap emoji rasterises cleanly; small enough to be quick. */
const PROBE_PX = 64;
const CANVAS_SCALE = 2;

/** Alpha below this is the tail of the antialiasing, not ink. */
const INK_ALPHA = 24;

type InkBounds = { top: number; bottom: number } | null;

/** Ink extent above and below the baseline, in px at `size`. */
function measureInk(
  ctx: CanvasRenderingContext2D,
  glyph: string,
  size: number,
  baselineY: number,
): InkBounds {
  const { width, height } = ctx.canvas;
  ctx.clearRect(0, 0, width, height);
  ctx.fillText(glyph, size * 0.25, baselineY);

  const { data } = ctx.getImageData(0, 0, width, height);

  // Scanned from both ends rather than in full: the first hit from each side is
  // the bound, and for a glyph occupying a third of the canvas that is a small
  // fraction of the pixels.
  let minY = -1;
  for (let y = 0; y < height && minY < 0; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (data[(y * width + x) * 4 + 3] > INK_ALPHA) {
        minY = y;
        break;
      }
    }
  }
  if (minY < 0) return null;

  let maxY = minY;
  for (let y = height - 1; y > minY; y -= 1) {
    let hit = false;
    for (let x = 0; x < width; x += 1) {
      if (data[(y * width + x) * 4 + 3] > INK_ALPHA) {
        hit = true;
        break;
      }
    }
    if (hit) {
      maxY = y;
      break;
    }
  }

  return { top: baselineY - minY, bottom: maxY - baselineY };
}

/**
 * The correction for this device's emoji font, in em, or null if it could not
 * be measured — a headless canvas, a privacy setting that blanks getImageData,
 * a glyph that rendered as nothing. Callers keep the stylesheet default in that
 * case rather than guessing.
 *
 * Takes the median across the sample so one unusually shaped glyph cannot move
 * the whole set; the per-glyph spread is well under half a pixel in practice,
 * which is why one number serves all of them.
 */
export function measureEmojiLift(glyphs: readonly string[]): number | null {
  if (typeof document === 'undefined' || glyphs.length === 0) return null;

  const fontFamily = getComputedStyle(document.body).fontFamily;
  const well = PROBE_PX * 2; // room for any line box the font asks for

  // Laid out but not painted, and off to the side so it cannot affect scroll
  // extent. Not `display: none` — that would leave nothing to measure.
  const holder = document.createElement('div');
  holder.setAttribute(
    'style',
    `position:absolute;left:-9999px;top:0;width:${well}px;height:${well}px;pointer-events:none;visibility:hidden`,
  );

  // Matches the .emoji recipe: a fixed square, flex-centred, line-height 1.
  const box = document.createElement('span');
  box.setAttribute(
    'style',
    `display:flex;align-items:center;justify-content:center;width:${well}px;height:${well}px;font-size:${PROBE_PX}px;line-height:1;font-family:${fontFamily}`,
  );

  // A flex container makes every *element* child its own flex item, so a marker
  // dropped straight into the box would be centred on its own and never touch
  // the glyph's baseline. This wrapper is the single flex item; the marker and
  // the glyph share the one line box inside it.
  const line = document.createElement('span');
  const mark = document.createElement('span');
  mark.setAttribute('style', 'display:inline-block;width:0;height:0');

  box.appendChild(line);
  holder.appendChild(box);
  document.body.appendChild(holder);

  try {
    const canvas = document.createElement('canvas');
    const size = PROBE_PX * CANVAS_SCALE;
    canvas.width = size * 3;
    canvas.height = size * 3;

    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;

    ctx.font = `${size}px ${fontFamily}`;
    ctx.textBaseline = 'alphabetic';
    const baselineY = size * 2;

    const lifts: number[] = [];
    for (const glyph of glyphs) {
      line.textContent = '';
      line.appendChild(mark);
      line.appendChild(document.createTextNode(glyph));

      const baselineFromTop =
        mark.getBoundingClientRect().bottom - box.getBoundingClientRect().top;

      const ink = measureInk(ctx, glyph, size, baselineY);
      if (!ink) continue;

      // Back to probe-size px, then to em.
      const inkCentre =
        baselineFromTop - (ink.top - ink.bottom) / (2 * CANVAS_SCALE);
      lifts.push((inkCentre - well / 2) / PROBE_PX);
    }

    if (lifts.length === 0) return null;

    lifts.sort((a, b) => a - b);
    const median = lifts[Math.floor(lifts.length / 2)];
    if (!Number.isFinite(median)) return null;

    return Math.max(-CLAMP_EM, Math.min(CLAMP_EM, Math.round(median * 1e4) / 1e4));
  } catch {
    // getImageData throws on a tainted or blocked canvas. Not worth a log: the
    // stylesheet default is a perfectly serviceable answer.
    return null;
  } finally {
    holder.remove();
  }
}
