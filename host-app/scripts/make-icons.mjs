import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';

const SIZE = 1024;
const MAGENTA = [191, 64, 250];
const INK = [4, 6, 7];
const WHITE = [255, 255, 255];
const assets = join(import.meta.dirname, '..', 'assets');

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc(buffer) {
  let c = 0xffffffff;
  for (const byte of buffer) c = crcTable[(c ^ byte) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const check = Buffer.alloc(4);
  check.writeUInt32BE(crc(body));
  return Buffer.concat([length, body, check]);
}

function png(pixels) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(SIZE, 0);
  header.writeUInt32BE(SIZE, 4);
  header.set([8, 6, 0, 0, 0], 8);
  const rows = Buffer.alloc((SIZE * 4 + 1) * SIZE);
  for (let y = 0; y < SIZE; y++) {
    pixels.copy(rows, y * (SIZE * 4 + 1) + 1, y * SIZE * 4, (y + 1) * SIZE * 4);
  }
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(rows)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const smooth = (edge) => Math.max(0, Math.min(1, edge + 0.5));

/** Two friends side by side: a solid dot and an open ring, overlapping slightly. */
function coverage(x, y, scale) {
  const offset = 96 * scale;
  const radius = 150 * scale;
  const left = Math.hypot(x - (SIZE / 2 - offset), y - SIZE / 2);
  const right = Math.hypot(x - (SIZE / 2 + offset), y - SIZE / 2);
  const dot = smooth(radius - left);
  const ring = smooth(22 * scale - Math.abs(right - (radius - 22 * scale)));
  return Math.max(dot, ring);
}

function draw(color, background, scale) {
  const pixels = Buffer.alloc(SIZE * SIZE * 4);
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const alpha = coverage(x + 0.5, y + 0.5, scale);
      const at = (y * SIZE + x) * 4;
      if (background) {
        for (let c = 0; c < 3; c++) pixels[at + c] = background[c] + (color[c] - background[c]) * alpha;
        pixels[at + 3] = 255;
      } else {
        pixels.set(color, at);
        pixels[at + 3] = alpha * 255;
      }
    }
  }
  return png(pixels);
}

function solid(color) {
  const pixels = Buffer.alloc(SIZE * SIZE * 4);
  for (let at = 0; at < pixels.length; at += 4) pixels.set([...color, 255], at);
  return png(pixels);
}

writeFileSync(join(assets, 'icon.png'), draw(INK, MAGENTA, 1));
writeFileSync(join(assets, 'splash-icon.png'), draw(INK, null, 1));
writeFileSync(join(assets, 'favicon.png'), draw(INK, MAGENTA, 1));
// Android crops adaptive icons, so the mark sits inside the safe centre.
writeFileSync(join(assets, 'android-icon-foreground.png'), draw(INK, null, 0.72));
writeFileSync(join(assets, 'android-icon-background.png'), solid(MAGENTA));
writeFileSync(join(assets, 'android-icon-monochrome.png'), draw(WHITE, null, 0.72));
