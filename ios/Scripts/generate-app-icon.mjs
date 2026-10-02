// Writes the iOS app icon as an Icon Composer file, ios/Flushes/AppIcon.icon,
// from the same source art and brand blue as scripts/generate-icons.mjs uses
// for apple-touch-icon.png.
//
// An Icon Composer file is layers rather than one flattened picture, so the
// system can light, refract and tint them itself (iOS 26 shows light, dark,
// clear and tinted icons). Here that is two things: the background fill,
// which is the brand blue in light appearance and the system's dark
// background in dark appearance, and one Liquid Glass group holding the roll,
// centred at 64% of the canvas height as before. Xcode builds the icons for
// iOS 17 and 18 from this file too.
//
// Apple does not publish the icon.json format. The keys used here are the
// ones Icon Composer writes, as documented from real files at
// https://github.com/peterpoliwoda/icon-composer-template, and the result is
// checked by building with Xcode 26 and looking at the simulator's home
// screen (see .github/workflows/ios.yml). Open the file in Icon Composer
// (Xcode > Open Developer Tool) to adjust it by eye.
//
// Run from the repository root:
//
//   npm i --no-save sharp && node ios/Scripts/generate-app-icon.mjs

import sharp from 'sharp';
import fs from 'node:fs';
import path from 'node:path';

const BRAND = { r: 0x6c, g: 0xac, b: 0xeb };
const ROLL = path.join('public', 'flushes-logo-tp.png');
const SIZE = 1024;
const FRACTION = 0.64;
const ICON = path.join('ios', 'Flushes', 'AppIcon.icon');
const LAYER = 'Roll.png';

const color = ({ r, g, b }) =>
  `srgb:${[r, g, b].map((c) => (c / 255).toFixed(5)).join(',')},1.00000`;

fs.mkdirSync(path.join(ICON, 'Assets'), { recursive: true });

// The roll on a transparent canvas the size of the icon, so the layer needs
// no position or scale in icon.json.
const roll = await sharp(ROLL)
  .resize({ height: Math.round(SIZE * FRACTION), fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
  .toBuffer();

await sharp({ create: { width: SIZE, height: SIZE, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
  .composite([{ input: roll, gravity: 'center' }])
  .png({ compressionLevel: 9 })
  .toFile(path.join(ICON, 'Assets', LAYER));

const icon = {
  'fill-specializations': [
    { value: { 'automatic-gradient': color(BRAND) } },
    { appearance: 'dark', value: 'system-dark' },
  ],
  groups: [
    {
      name: 'Roll',
      layers: [{ name: 'Roll', 'image-name': LAYER, glass: true }],
      shadow: { kind: 'neutral', opacity: 0.5 },
      // Opaque, so the roll stays white rather than taking on the blue
      // behind it; the glass still gives it edges and highlights.
      translucency: { enabled: false, value: 0.5 },
      specular: true,
    },
  ],
  'supported-platforms': { squares: 'shared' },
};

fs.writeFileSync(path.join(ICON, 'icon.json'), `${JSON.stringify(icon, null, 2)}\n`);
console.log(`wrote ${ICON}`);
