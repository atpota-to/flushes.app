// Writes the iOS app icon from the same source art and the same recipe as
// scripts/generate-icons.mjs uses for apple-touch-icon.png: the brand blue,
// the soft sheen, the roll centred at 64% of the height, flattened opaque
// because iOS composites any transparency onto black. iOS wants one 1024px
// square and applies its own mask.
//
// Run from the repository root:
//
//   npm i --no-save sharp && node ios/Scripts/generate-app-icon.mjs

import sharp from 'sharp';
import path from 'node:path';

const BRAND = '#6cacEB';
const ROLL = path.join('public', 'flushes-logo-tp.png');
const SIZE = 1024;
const FRACTION = 0.64;
const OUT = path.join('ios', 'Flushes', 'Assets.xcassets', 'AppIcon.appiconset', 'AppIcon.png');

const sheen = Buffer.from(
  `<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${SIZE}">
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
     <rect width="${SIZE}" height="${SIZE}" fill="url(#s)"/>
     <rect width="${SIZE}" height="${SIZE}" fill="url(#d)"/>
   </svg>`,
);

const roll = await sharp(ROLL)
  .resize({ height: Math.round(SIZE * FRACTION), fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
  .toBuffer();

await sharp({ create: { width: SIZE, height: SIZE, channels: 4, background: BRAND } })
  .composite([{ input: sheen, top: 0, left: 0 }, { input: roll, gravity: 'center' }])
  .flatten({ background: BRAND })
  .removeAlpha()
  .png({ compressionLevel: 9 })
  .toFile(OUT);

console.log(`wrote ${OUT}`);
