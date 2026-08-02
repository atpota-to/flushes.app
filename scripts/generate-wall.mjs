// Rebuilds the two --wall SVG data URIs in src/app/globals.css.
// Run `node scripts/generate-wall.mjs` and paste the printed values if the
// palette or the chosen settings ever change.
//
// The diamond builder from the design mockup, at the chosen settings:
// strength 0.12, roundness 0.40 (rx 9 at 2x = 4.5px rendered), finish Wet.
function hex2rgb(h) {
  h = h.replace('#', '');
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}
function mix(a, b, t) {
  const A = hex2rgb(a), B = hex2rgb(b);
  const to2 = (n) => Math.round(n).toString(16).padStart(2, '0');
  return '#' + to2(A[0] + (B[0] - A[0]) * t) + to2(A[1] + (B[1] - A[1]) * t) + to2(A[2] + (B[2] - A[2]) * t);
}
const s = 0.12, rx = 9;

function colors(dark) {
  if (dark) {
    const ground = '#0e1c28';
    const lift = 0.012 + 0.055 * s;
    const face = mix(ground, '#ffffff', lift);
    return {
      face,
      face2: mix(ground, '#ffffff', lift * 0.35),
      lightFace: mix(face, '#ffffff', (0.015 + 0.075 * s) * 1.8),
      grout: mix(ground, '#000000', 0.05 + 0.36 * s),
    };
  }
  const ground = '#dceefb', ink = '#1b4f7a';
  const lift = 0.04 + 0.28 * s;
  const face = mix(ground, '#ffffff', lift);
  return {
    face,
    face2: mix(ground, '#ffffff', lift * 0.3),
    lightFace: mix(face, '#ffffff', (0.05 + 0.2 * s) * 2.2),
    grout: mix(ground, ink, 0.015 + 0.115 * s),
  };
}

function svg(c) {
  const dia = (cx, cy, fill) =>
    `<rect x='${cx - 26}' y='${cy - 26}' width='52' height='52' rx='${rx}' fill='${fill}' transform='rotate(45 ${cx} ${cy})'/>`;
  const body =
    `<svg xmlns='http://www.w3.org/2000/svg' width='80' height='80'>` +
    `<defs><linearGradient id='f' x1='0' y1='0' x2='0' y2='1'>` +
    `<stop offset='0' stop-color='${c.lightFace}'/><stop offset='0.62' stop-color='${c.face}'/>` +
    `</linearGradient></defs>` +
    `<rect width='80' height='80' fill='${c.grout}'/>` +
    dia(40, 40, "url(#f)") +
    dia(0, 0, c.face2) + dia(80, 0, c.face2) + dia(0, 80, c.face2) + dia(80, 80, c.face2) +
    `</svg>`;
  return 'url("data:image/svg+xml,' + encodeURIComponent(body) + '")';
}

import fs from 'node:fs';
const light = svg(colors(false)), dark = svg(colors(true));
fs.writeFileSync('wall-light.txt', light);
fs.writeFileSync('wall-dark.txt', dark);
console.log('light colors:', JSON.stringify(colors(false)));
console.log('dark colors: ', JSON.stringify(colors(true)));
console.log('sizes:', light.length, dark.length);
