// Rebuilds the PWA icon set from the two source marks in public/.
//
//   node scripts/generate-icons.mjs
//
// Run it if favicon.png or flushes-logo-tp.png ever change. The outputs are
// committed, so this is not part of the build — same arrangement as
// generate-wall.mjs. `sharp` is not a dependency of the app; install it for the
// run and drop it again:
//
//   npm i --no-save sharp && node scripts/generate-icons.mjs
//
// Three shapes come out of it, because the platforms want genuinely different
// things and shipping one square to all of them is what makes a home screen
// icon look wrong:
//
//   icon-*.png           the mark as it already is — a blue disc with
//                        transparent corners. This is `purpose: any`, which is
//                        drawn UNMASKED (Chrome's install dialog, the desktop
//                        taskbar, notification badges), so the disc has to be
//                        the icon's own silhouette.
//
//   icon-maskable-*.png  full-bleed blue with the roll inside the safe zone.
//                        `purpose: maskable` icons are cropped to whatever
//                        shape the launcher wants — circle, squircle, teardrop,
//                        rounded square — and the spec only guarantees the
//                        centre circle of 80% diameter survives. Handing the
//                        disc to a maskable slot is the classic bug: Android
//                        crops the disc to a circle inscribed in itself and you
//                        get a shrunken blue pill with clipped edges.
//
//   apple-touch-icon.png full-bleed, opaque, 180px. iOS applies its own
//                        squircle and composites anything transparent onto
//                        BLACK, so the disc's corners would come out as four
//                        dark wedges.

import sharp from 'sharp';
import fs from 'node:fs/promises';
import path from 'node:path';

const PUBLIC = 'public';
const OUT = path.join(PUBLIC, 'icons');

/* The mark's own blue, sampled from favicon.png rather than taken from the
   palette: --sky is #5badf0 and the disc is #6cacEB, and the icons have to
   agree with the artwork they are cut from, not with a token they never
   used. */
const BRAND = '#6cacEB';

/* The roll, alone on transparency. */
const ROLL = path.join(PUBLIC, 'flushes-logo-tp.png');
/* The finished mark — blue disc plus roll. */
const DISC = path.join(PUBLIC, 'favicon.png');

/**
 * How tall the roll is drawn, as a fraction of the canvas.
 *
 * Maskable is the tighter constraint. The safe zone is a circle of 80% of the
 * icon's width, so the roll's half-diagonal has to stay under 0.4:
 *
 *   h = 0.58  ->  w = 0.58 * 805/906 = 0.515
 *                 half-diagonal = sqrt(0.2575^2 + 0.29^2) = 0.388   ok
 *
 * and that is the ink's bounding BOX; the roll is a cylinder, so its actual
 * corners are empty and the real margin is larger still.
 *
 * Apple's icon is masked to a squircle rather than a circle, which is far more
 * forgiving, so the roll can sit closer to the size it is in the disc (~0.68
 * of the disc's diameter) without crowding the corners.
 */
const ROLL_HEIGHT = { maskable: 0.58, apple: 0.64 };

/**
 * The wet finish, as the design system's rule 4 would have it: a soft sheen off
 * the top and a faint settle at the bottom, so a 512px field of flat blue reads
 * as an inflated surface rather than as a swatch. Deliberately weaker than
 * --cap — an icon is looked at small and at an angle, and the hard shine line
 * that works on a 44px pill turns into a visible seam across a home screen.
 */
const sheen = (size) => Buffer.from(
  `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}">
     <defs>
       <linearGradient id="s" x1="0" y1="0" x2="0" y2="1">
         <stop offset="0" stop-color="#ffffff" stop-opacity="0.16"/>
         <stop offset="0.6" stop-color="#ffffff" stop-opacity="0"/>
       </linearGradient>
       <linearGradient id="d" x1="0" y1="0" x2="0" y2="1">
         <stop offset="0.72" stop-color="#1b4f7a" stop-opacity="0"/>
         <stop offset="1" stop-color="#1b4f7a" stop-opacity="0.07"/>
       </linearGradient>
     </defs>
     <rect width="${size}" height="${size}" fill="url(#s)"/>
     <rect width="${size}" height="${size}" fill="url(#d)"/>
   </svg>`,
);

/** The disc, resized. Transparency preserved — see the header. */
async function disc(size, file) {
  await sharp(DISC)
    .resize(size, size, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .png({ compressionLevel: 9 })
    .toFile(path.join(OUT, file));
  return file;
}

/** Full-bleed blue, sheen, roll centred at `fraction` of the height. */
async function bleed(size, fraction, file, { opaque = false } = {}) {
  const rollHeight = Math.round(size * fraction);
  const roll = await sharp(ROLL)
    .resize({ height: rollHeight, fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .toBuffer();

  let img = sharp({
    create: { width: size, height: size, channels: 4, background: BRAND },
  }).composite([
    { input: sheen(size), top: 0, left: 0 },
    { input: roll, gravity: 'center' },
  ]);

  // iOS composites alpha onto black, so the apple icon is flattened here rather
  // than left to chance.
  if (opaque) img = img.flatten({ background: BRAND }).removeAlpha();

  await img.png({ compressionLevel: 9 }).toFile(file);
  return file;
}

await fs.mkdir(OUT, { recursive: true });

const written = [
  await disc(192, 'icon-192.png'),
  await disc(512, 'icon-512.png'),
  await bleed(192, ROLL_HEIGHT.maskable, path.join(OUT, 'icon-maskable-192.png')),
  await bleed(512, ROLL_HEIGHT.maskable, path.join(OUT, 'icon-maskable-512.png')),
  // At the root, not under icons/: iOS and a long tail of link previewers and
  // feed readers probe /apple-touch-icon.png directly when a page carries no
  // <link rel="apple-touch-icon">, and there is no cost to answering.
  await bleed(180, ROLL_HEIGHT.apple, path.join(PUBLIC, 'apple-touch-icon.png'), { opaque: true }),
];

console.log(written.map((f) => `wrote ${f}`).join('\n'));
