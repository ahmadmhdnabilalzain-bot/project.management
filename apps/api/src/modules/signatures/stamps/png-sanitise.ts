import { inflateSync } from 'node:zlib';
import { stampImageInvalid } from './stamp.errors.js';

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
/** Bounds the memory a decoded image takes; a stamp is drawn a few centimetres wide. */
const MAX_SIDE_PIXELS = 2000;
/** The values of the header's colour type, each with its samples per pixel. */
const SAMPLES: Readonly<Record<number, number>> = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };
const DEPTHS: ReadonlySet<number> = new Set([1, 2, 4, 8, 16]);
/** What is needed to draw the image. Every other chunk that may be skipped is dropped. */
const KEPT: ReadonlySet<string> = new Set(['IHDR', 'PLTE', 'tRNS', 'IDAT', 'IEND']);
const ANIMATION: ReadonlySet<string> = new Set(['acTL', 'fcTL', 'fdAT']);

interface Chunk {
  readonly type: string;
  readonly data: Buffer;
  /** Length, type, data and checksum, as in the file. */
  readonly whole: Buffer;
}

/** The chunks up to and including `IEND`; anything after it is not read. */
function chunksOf(bytes: Buffer): Chunk[] {
  const chunks: Chunk[] = [];
  let at = SIGNATURE.length;
  while (at + 12 <= bytes.length) {
    const length = bytes.readUInt32BE(at);
    const next = at + 12 + length;
    if (next > bytes.length) break;
    const type = bytes.toString('ascii', at + 4, at + 8);
    chunks.push({
      type,
      data: bytes.subarray(at + 8, at + 8 + length),
      whole: bytes.subarray(at, next),
    });
    if (type === 'IEND') return chunks;
    at = next;
  }
  throw stampImageInvalid('it is cut short');
}

/** A chunk whose name starts with a capital may not be skipped by a reader. */
const isCritical = (type: string): boolean => /^[A-Z]/.test(type);

/** The length the pixel data must inflate to, from a header within the limits. */
function pixelBytes(header: Buffer): number {
  const width = header.readUInt32BE(0);
  const height = header.readUInt32BE(4);
  for (const side of [width, height]) {
    if (side < 1 || side > MAX_SIDE_PIXELS) throw stampImageInvalid('its size in pixels');
  }
  const depth = header.readUInt8(8);
  const samples = SAMPLES[header.readUInt8(9)];
  if (!DEPTHS.has(depth) || samples === undefined) throw stampImageInvalid('its colour format');
  // Compression, filter and interlace: only the plain forms.
  if (header.readUInt8(10) !== 0 || header.readUInt8(11) !== 0 || header.readUInt8(12) !== 0) {
    throw stampImageInvalid('it is interlaced or uses an unknown method');
  }
  return height * (1 + Math.ceil((width * samples * depth) / 8));
}

function assertPixels(data: Buffer, expected: number): void {
  let length: number;
  try {
    // One byte over is enough to know the file lies; the limit stops a decompression bomb.
    length = inflateSync(data, { maxOutputLength: expected + 1 }).length;
  } catch {
    throw stampImageInvalid('its pixels cannot be read or are more than its size says');
  }
  if (length !== expected) throw stampImageInvalid('its pixels do not match its size');
}

/**
 * The image with only what is drawn, after every part a decoder would open has been bounded: one
 * header, within the limits, and pixel data of exactly the length that header means. A decoder that
 * read a second header or a compressed side chunk would otherwise not be held by those limits.
 */
export function sanitisePng(bytes: Buffer): Buffer {
  if (!bytes.subarray(0, SIGNATURE.length).equals(SIGNATURE)) {
    throw stampImageInvalid('it is not a PNG');
  }
  const chunks = chunksOf(bytes);
  const [header, ...rest] = chunks;
  if (header?.type !== 'IHDR' || header.data.length !== 13) {
    throw stampImageInvalid('it has no image header');
  }
  if (rest.some((chunk) => chunk.type === 'IHDR')) throw stampImageInvalid('it has two headers');
  if (rest.some((chunk) => ANIMATION.has(chunk.type))) throw stampImageInvalid('it is animated');
  if (rest.some((chunk) => isCritical(chunk.type) && !KEPT.has(chunk.type))) {
    throw stampImageInvalid('it needs something unknown to be drawn');
  }
  const pixels = chunks.filter((chunk) => chunk.type === 'IDAT').map((chunk) => chunk.data);
  if (pixels.length === 0) throw stampImageInvalid('it has no pixels');
  assertPixels(Buffer.concat(pixels), pixelBytes(header.data));
  return Buffer.concat([
    SIGNATURE,
    ...chunks.filter((chunk) => KEPT.has(chunk.type)).map((chunk) => chunk.whole),
  ]);
}
