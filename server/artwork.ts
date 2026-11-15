import { readFileSync } from 'node:fs';

/**
 * Reads the cover picture embedded in a song file, without any library:
 * ID3v2 APIC/PIC frames (MP3), FLAC PICTURE blocks and MP4 `covr` atoms (M4A/AAC).
 */
export type Artwork = { data: Buffer; type: string };

const syncsafe = (bytes: Buffer, at: number) =>
  ((bytes[at] & 0x7f) << 21) | ((bytes[at + 1] & 0x7f) << 14) | ((bytes[at + 2] & 0x7f) << 7) | (bytes[at + 3] & 0x7f);

function sniff(data: Buffer): string | null {
  if (data[0] === 0xff && data[1] === 0xd8) return 'image/jpeg';
  if (data.subarray(0, 4).toString('latin1') === '\x89PNG') return 'image/png';
  if (data.subarray(8, 12).toString('latin1') === 'WEBP') return 'image/webp';
  return null;
}

function picture(data: Buffer): Artwork | null {
  const type = sniff(data);
  return type ? { data, type } : null;
}

/** Skips a text string in the given ID3 encoding, returning the index after its terminator. */
function skipText(bytes: Buffer, at: number, encoding: number, end: number): number {
  if (encoding === 1 || encoding === 2) {
    let index = at;
    while (index + 1 < end && !(bytes[index] === 0 && bytes[index + 1] === 0)) index += 2;
    return index + 2;
  }
  const zero = bytes.indexOf(0, at);
  return zero < 0 || zero > end ? end : zero + 1;
}

function fromId3(bytes: Buffer): Artwork | null {
  if (bytes.subarray(0, 3).toString('latin1') !== 'ID3') return null;
  const version = bytes[3];
  const tagEnd = 10 + syncsafe(bytes, 6);
  let at = 10;
  if (bytes[5] & 0x40 && version >= 3) at += version === 4 ? syncsafe(bytes, 10) : bytes.readUInt32BE(10) + 4;
  while (at + 10 < tagEnd && bytes[at] !== 0) {
    if (version === 2) {
      const id = bytes.subarray(at, at + 3).toString('latin1');
      const size = (bytes[at + 3] << 16) | (bytes[at + 4] << 8) | bytes[at + 5];
      const body = at + 6;
      if (id === 'PIC') {
        // encoding, 3-byte format, picture type, description, data
        const start = skipText(bytes, body + 5, bytes[body], body + size);
        return picture(bytes.subarray(start, body + size));
      }
      at = body + size;
      continue;
    }
    const id = bytes.subarray(at, at + 4).toString('latin1');
    const size = version === 4 ? syncsafe(bytes, at + 4) : bytes.readUInt32BE(at + 4);
    const body = at + 10;
    if (id === 'APIC') {
      const encoding = bytes[body];
      const mimeEnd = bytes.indexOf(0, body + 1);
      const start = skipText(bytes, mimeEnd + 2, encoding, body + size);
      return picture(bytes.subarray(start, body + size));
    }
    at = body + size;
  }
  return null;
}

function fromFlac(bytes: Buffer): Artwork | null {
  if (bytes.subarray(0, 4).toString('latin1') !== 'fLaC') return null;
  let at = 4;
  while (at + 4 <= bytes.length) {
    const last = bytes[at] & 0x80;
    const type = bytes[at] & 0x7f;
    const size = (bytes[at + 1] << 16) | (bytes[at + 2] << 8) | bytes[at + 3];
    const body = at + 4;
    if (type === 6) {
      let p = body + 4;
      p += 4 + bytes.readUInt32BE(p); // MIME type
      p += 4 + bytes.readUInt32BE(p); // description
      p += 16; // width, height, depth, colours
      const length = bytes.readUInt32BE(p);
      return picture(bytes.subarray(p + 4, p + 4 + length));
    }
    if (last) break;
    at = body + size;
  }
  return null;
}

/** Walks MP4 atoms down moov > udta > meta > ilst > covr > data. */
function fromMp4(bytes: Buffer): Artwork | null {
  const find = (start: number, end: number, name: string): [number, number] | null => {
    let at = start;
    while (at + 8 <= end) {
      let size = bytes.readUInt32BE(at);
      const type = bytes.subarray(at + 4, at + 8).toString('latin1');
      let header = 8;
      if (size === 1) {
        size = Number(bytes.readBigUInt64BE(at + 8));
        header = 16;
      } else if (size === 0) {
        size = end - at;
      }
      if (size < header) return null;
      if (type === name) return [at + header, at + size];
      at += size;
    }
    return null;
  };
  if (bytes.subarray(4, 8).toString('latin1') !== 'ftyp') return null;
  let range: [number, number] | null = [0, bytes.length];
  for (const name of ['moov', 'udta', 'meta', 'ilst', 'covr', 'data']) {
    range = find(range[0], range[1], name);
    if (!range) return null;
    if (name === 'meta') range = [range[0] + 4, range[1]]; // version and flags
  }
  return picture(bytes.subarray(range[0] + 8, range[1])); // data type and locale
}

const cache = new Map<string, Artwork | null>();

export function readArtwork(path: string): Artwork | null {
  if (cache.has(path)) return cache.get(path)!;
  let artwork: Artwork | null = null;
  try {
    const bytes = readFileSync(path);
    artwork = fromId3(bytes) ?? fromFlac(bytes) ?? fromMp4(bytes);
  } catch {
    artwork = null;
  }
  cache.set(path, artwork);
  return artwork;
}

export function forgetArtwork(path: string) {
  cache.delete(path);
}
