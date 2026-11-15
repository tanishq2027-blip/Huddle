// Copies the UI fonts into the web app and turns them into .ttf for Android, which
// cannot load .woff. WOFF 1 is plain zlib-compressed tables, so unpacking needs no tools.
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { inflateSync } from 'node:zlib';

const root = join(import.meta.dirname, '..', '..');
const source = (pkg, file) => join(root, 'node_modules', '@fontsource', pkg, 'files', file);

const FONTS = [
  { pkg: 'plus-jakarta-sans', file: 'plus-jakarta-sans-latin-400-normal', web: 'sans-400', native: 'PlusJakartaSans-Regular' },
  { pkg: 'plus-jakarta-sans', file: 'plus-jakarta-sans-latin-500-normal', web: 'sans-500', native: 'PlusJakartaSans-Medium' },
  { pkg: 'plus-jakarta-sans', file: 'plus-jakarta-sans-latin-600-normal', web: 'sans-600', native: 'PlusJakartaSans-SemiBold' },
  { pkg: 'instrument-serif', file: 'instrument-serif-latin-400-italic', web: 'serif-italic', native: 'InstrumentSerif-Italic' },
];

function woffToTtf(woff) {
  const flavor = woff.readUInt32BE(4);
  const count = woff.readUInt16BE(12);
  const tables = [];
  for (let i = 0; i < count; i++) {
    const at = 44 + i * 20;
    const offset = woff.readUInt32BE(at + 4);
    const compressed = woff.readUInt32BE(at + 8);
    const length = woff.readUInt32BE(at + 12);
    const raw = woff.subarray(offset, offset + compressed);
    tables.push({
      tag: woff.subarray(at, at + 4),
      checksum: woff.readUInt32BE(at + 16),
      data: compressed < length ? inflateSync(raw) : raw,
    });
  }
  const power = 2 ** Math.floor(Math.log2(count));
  const header = Buffer.alloc(12 + count * 16);
  header.writeUInt32BE(flavor, 0);
  header.writeUInt16BE(count, 4);
  header.writeUInt16BE(power * 16, 6);
  header.writeUInt16BE(Math.log2(power), 8);
  header.writeUInt16BE(count * 16 - power * 16, 10);
  const chunks = [header];
  let offset = header.length;
  tables.forEach((table, i) => {
    const at = 12 + i * 16;
    table.tag.copy(header, at);
    header.writeUInt32BE(table.checksum, at + 4);
    header.writeUInt32BE(offset, at + 8);
    header.writeUInt32BE(table.data.length, at + 12);
    const padded = Buffer.alloc((table.data.length + 3) & ~3);
    table.data.copy(padded);
    chunks.push(padded);
    offset += padded.length;
  });
  return Buffer.concat(chunks);
}

const webDir = join(root, 'public', 'fonts');
const nativeDir = join(import.meta.dirname, '..', 'assets', 'fonts');
mkdirSync(webDir, { recursive: true });
mkdirSync(nativeDir, { recursive: true });
for (const font of FONTS) {
  copyFileSync(source(font.pkg, `${font.file}.woff2`), join(webDir, `${font.web}.woff2`));
  writeFileSync(join(nativeDir, `${font.native}.ttf`), woffToTtf(readFileSync(source(font.pkg, `${font.file}.woff`))));
}
// The fonts are OFL-licensed: the licence travels with every copy.
for (const pkg of new Set(FONTS.map((font) => font.pkg))) {
  for (const dir of [webDir, nativeDir]) copyFileSync(join(root, 'node_modules', '@fontsource', pkg, 'LICENSE'), join(dir, `${pkg}-LICENSE.txt`));
}
console.log(`fonts: ${FONTS.length} web, ${FONTS.length} native`);
