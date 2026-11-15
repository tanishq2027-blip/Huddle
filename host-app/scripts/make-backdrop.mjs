// Renders the backdrop: an original "liquid chrome" picture in the Huddle palette. Flowing
// folds come from domain-warped noise; bright folds turn periwinkle and white, edges pick up
// cyan and pink fringes, and a few horizontal bands are smeared like a scan glitch.
// The app and the guest page only move this picture; nothing is painted per frame.
//   host-app/assets/backdrop.png  (app)
//   public/backdrop.png            (guest browsers)
import { copyFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';

const W = 432;
const H = 936;

// ---------- PNG ----------
const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc = (buffer) => {
  let c = 0xffffffff;
  for (const byte of buffer) c = crcTable[(c ^ byte) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type, data) => {
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const check = Buffer.alloc(4);
  check.writeUInt32BE(crc(body));
  return Buffer.concat([length, body, check]);
};
function png(rgb) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(W, 0);
  header.writeUInt32BE(H, 4);
  header.set([8, 2, 0, 0, 0], 8);
  const rows = Buffer.alloc((W * 3 + 1) * H);
  for (let y = 0; y < H; y++) {
    rows[y * (W * 3 + 1)] = 1; // "sub" filter compresses smooth gradients well
    for (let x = 0; x < W * 3; x++) {
      const at = y * W * 3 + x;
      const left = x >= 3 ? rgb[at - 3] : 0;
      rows[y * (W * 3 + 1) + 1 + x] = (rgb[at] - left) & 255;
    }
  }
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(rows, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

// ---------- Noise ----------
const hash = (x, y) => {
  let h = (x * 374761393 + y * 668265263) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
};
const smooth = (t) => t * t * (3 - 2 * t);
function noise(x, y) {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = smooth(x - xi);
  const yf = smooth(y - yi);
  const a = hash(xi, yi);
  const b = hash(xi + 1, yi);
  const c = hash(xi, yi + 1);
  const d = hash(xi + 1, yi + 1);
  return a + (b - a) * xf + (c - a) * yf + (a - b - c + d) * xf * yf;
}
function fbm(x, y) {
  let value = 0;
  let amplitude = 0.5;
  for (let octave = 0; octave < 4; octave++) {
    value += amplitude * noise(x, y);
    // Rotate a little each octave so no grid shows.
    const nx = 1.6 * x + 1.2 * y;
    y = -1.2 * x + 1.6 * y;
    x = nx;
    amplitude *= 0.45;
  }
  return value;
}
/** Warped twice: smooth noise bent by noise, which gives the liquid folds. */
function folds(x, y) {
  const qx = fbm(x, y);
  const qy = fbm(x + 5.2, y + 1.3);
  const rx = fbm(x + 2.4 * qx + 1.7, y + 2.4 * qy + 9.2);
  const ry = fbm(x + 2.4 * qx + 8.3, y + 2.4 * qy + 2.8);
  return fbm(x + 2.4 * rx, y + 2.4 * ry);
}

// ---------- Colour ----------
const INK = [5, 6, 20];
const NAVY = [18, 14, 70];
const ULTRASONIC = [73, 40, 194];
const BLUE = [56, 72, 214];
const PERIWINKLE = [227, 217, 252];
const WHITE = [250, 248, 255];
const CYAN = [120, 230, 255];
const PINK = [240, 160, 230];
const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
const clamp = (t) => Math.max(0, Math.min(1, t));
const band = (t, from, to) => clamp((t - from) / (to - from));

function colour(f) {
  // Dark valleys, blue body, pale crests and a hot white sheen on the brightest folds.
  let c = mix(INK, NAVY, band(f, 0.22, 0.42));
  c = mix(c, ULTRASONIC, band(f, 0.4, 0.52));
  c = mix(c, BLUE, band(f, 0.5, 0.6));
  c = mix(c, PERIWINKLE, band(f, 0.6, 0.72) ** 1.5);
  c = mix(c, WHITE, band(f, 0.72, 0.8) ** 2);
  return c;
}

const SCALE = 1.25;
// The fold field, softened before colouring so the surface reads as silk, not marble.
const field = new Float32Array(W * H);
for (let y = 0; y < H; y++) {
  for (let x = 0; x < W; x++) field[y * W + x] = folds((x / W) * SCALE, (y / H) * SCALE * (H / W) * 0.6);
}
function blur(values, radius) {
  const tmp = new Float32Array(values.length);
  for (let pass = 0; pass < 3; pass++) {
    for (let y = 0; y < H; y++) {
      let sum = 0;
      for (let x = -radius; x <= radius; x++) sum += values[y * W + Math.max(0, Math.min(W - 1, x))];
      for (let x = 0; x < W; x++) {
        tmp[y * W + x] = sum / (radius * 2 + 1);
        sum += values[y * W + Math.min(W - 1, x + radius + 1)] - values[y * W + Math.max(0, x - radius)];
      }
    }
    for (let x = 0; x < W; x++) {
      let sum = 0;
      for (let y = -radius; y <= radius; y++) sum += tmp[Math.max(0, Math.min(H - 1, y)) * W + x];
      for (let y = 0; y < H; y++) {
        values[y * W + x] = sum / (radius * 2 + 1);
        sum += tmp[Math.min(H - 1, y + radius + 1) * W + x] - tmp[Math.max(0, y - radius) * W + x];
      }
    }
  }
}
blur(field, 4);
// Stretch the softened field back to the full range, so crests still reach white.
let low = Infinity, high = -Infinity;
for (const value of field) { low = Math.min(low, value); high = Math.max(high, value); }
for (let i = 0; i < field.length; i++) field[i] = 0.08 + ((field[i] - low) / (high - low)) * 0.76;
const pixels = new Float32Array(W * H * 3);
for (let y = 0; y < H; y++) {
  for (let x = 0; x < W; x++) {
    const f = field[y * W + x];
    let c = colour(f);
    // Chromatic fringe: where the fold changes quickly, edges split into cyan and pink.
    const edge = (field[y * W + Math.min(W - 1, x + 3)] - f) * 3;
    c = mix(c, edge > 0 ? CYAN : PINK, clamp(Math.abs(edge) * 9) * band(f, 0.4, 0.62) * 0.55);
    const at = (y * W + x) * 3;
    pixels[at] = c[0];
    pixels[at + 1] = c[1];
    pixels[at + 2] = c[2];
  }
}

// Scan-glitch smears: a few thin bands are dragged sideways, fading in from one edge.
const SMEARS = [
  { y: 0.12, h: 0.035, side: 1 },
  { y: 0.31, h: 0.02, side: -1 },
  { y: 0.47, h: 0.03, side: 1 },
  { y: 0.66, h: 0.025, side: -1 },
  { y: 0.84, h: 0.03, side: 1 },
];
for (const smear of SMEARS) {
  const top = Math.round(smear.y * H);
  const rows = Math.round(smear.h * H);
  for (let y = top; y < Math.min(H, top + rows); y++) {
    const fade = Math.sin(((y - top) / rows) * Math.PI);
    const source = new Float32Array(pixels.subarray(y * W * 3, (y + 1) * W * 3));
    for (let x = 0; x < W; x++) {
      const reach = smear.side > 0 ? x / W : 1 - x / W;
      const strength = fade * reach ** 2;
      const length = Math.round(4 + strength * 70);
      let r = 0, g = 0, b = 0;
      for (let k = 0; k < length; k++) {
        const sx = Math.max(0, Math.min(W - 1, x - smear.side * k));
        r += source[sx * 3];
        g += source[sx * 3 + 1];
        b += source[sx * 3 + 2];
      }
      const at = (y * W + x) * 3;
      pixels[at] += (r / length - pixels[at]) * strength;
      pixels[at + 1] += (g / length - pixels[at + 1]) * strength;
      pixels[at + 2] += (b / length - pixels[at + 2]) * strength;
    }
  }
}

// Frosted pass: soften the whole picture, as if seen through etched glass.
const FROST = 9;
for (let channel = 0; channel < 3; channel++) {
  const values = new Float32Array(W * H);
  for (let i = 0; i < W * H; i++) values[i] = pixels[i * 3 + channel];
  blur(values, FROST);
  for (let i = 0; i < W * H; i++) pixels[i * 3 + channel] = values[i];
}

const rgb = Buffer.alloc(W * H * 3);
for (let i = 0; i < rgb.length; i++) rgb[i] = Math.round(Math.max(0, Math.min(255, pixels[i])));
const out = join(import.meta.dirname, '..', 'assets', 'backdrop.png');
writeFileSync(out, png(rgb));
copyFileSync(out, join(import.meta.dirname, '..', '..', 'public', 'backdrop.png'));
console.log('backdrop.png written');
