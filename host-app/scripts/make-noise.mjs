// Draws assets/noise.png: a small tile of fine grain, laid over the backdrop to give it a
// frosted-glass texture. Seeded, so the file only changes if this script does.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';

const SIZE = 160;
let seed = 7;
const random = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);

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

// Grey-and-alpha pixels: light and dark specks, each faint.
const rows = Buffer.alloc((SIZE * 2 + 1) * SIZE);
for (let y = 0; y < SIZE; y++) {
  for (let x = 0; x < SIZE; x++) {
    const at = y * (SIZE * 2 + 1) + 1 + x * 2;
    const value = random();
    rows[at] = value > 0.5 ? 255 : 0;
    rows[at + 1] = Math.round(Math.abs(value - 0.5) * 2 * 90);
  }
}
const header = Buffer.alloc(13);
header.writeUInt32BE(SIZE, 0);
header.writeUInt32BE(SIZE, 4);
header.set([8, 4, 0, 0, 0], 8);
// Saved as @3x so Android draws one noise pixel per screen pixel: the finest possible grain.
const file = Buffer.concat([
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
  chunk('IHDR', header),
  chunk('IDAT', deflateSync(rows)),
  chunk('IEND', Buffer.alloc(0)),
]);
for (const name of ['noise.png', 'noise@3x.png']) writeFileSync(join(import.meta.dirname, '..', 'assets', name), file);
console.log('noise written');
