import { crc32, deflateSync, inflateSync } from 'node:zlib';
import { MAX_STAMP_IMAGE_BYTES } from '@pm/contracts';
import { stampImageInvalid } from './stamp.errors.js';

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
/** Bounds the memory a decoded image takes; a stamp is drawn a few centimetres wide. */
const MAX_SIDE_PIXELS = 2000;
/** The colour type whose pixels are numbers of colours in a `PLTE` chunk. */
const PALETTE = 3;
/** Each colour type: its samples per pixel and the bit depths the format allows it. */
const COLOUR_TYPES: Readonly<Record<number, readonly [number, readonly number[]]>> = {
  0: [1, [1, 2, 4, 8, 16]],
  2: [3, [8, 16]],
  3: [1, [1, 2, 4, 8]],
  4: [2, [8, 16]],
  6: [4, [8, 16]],
};
/** What is needed to draw the image. Every other chunk that may be skipped is dropped. */
const KNOWN: ReadonlySet<string> = new Set(['IHDR', 'PLTE', 'tRNS', 'IDAT', 'IEND']);
const ANIMATION: ReadonlySet<string> = new Set(['acTL', 'fcTL', 'fdAT']);

interface Chunk {
  readonly type: string;
  readonly data: Buffer;
}

/** The chunks up to and including `IEND`; anything after it is not read. */
function chunksOf(bytes: Buffer): Chunk[] {
  const chunks: Chunk[] = [];
  let at = SIGNATURE.length;
  while (at + 12 <= bytes.length) {
    const length = bytes.readUInt32BE(at);
    const next = at + 12 + length;
    if (next > bytes.length) break;
    // Byte for byte: `ascii` would drop the high bit and take a look-alike for a real name.
    const type = bytes.toString('latin1', at + 4, at + 8);
    if (!/^[A-Za-z]{4}$/.test(type)) throw stampImageInvalid('it has a damaged chunk');
    chunks.push({ type, data: bytes.subarray(at + 8, at + 8 + length) });
    if (type === 'IEND') return chunks;
    at = next;
  }
  throw stampImageInvalid('it is cut short');
}

function framed({ type, data }: Chunk): Buffer {
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const chunk = Buffer.alloc(body.length + 8);
  chunk.writeUInt32BE(data.length, 0);
  body.copy(chunk, 4);
  chunk.writeUInt32BE(crc32(body), body.length + 4);
  return chunk;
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
  const [samples, depths] = COLOUR_TYPES[header.readUInt8(9)] ?? [0, []];
  // A combination the format does not have would be taken here and fail later on a document.
  if (!depths.includes(depth)) throw stampImageInvalid('its colour format');
  // Compression, filter and interlace: only the plain forms.
  if (header.readUInt8(10) !== 0 || header.readUInt8(11) !== 0 || header.readUInt8(12) !== 0) {
    throw stampImageInvalid('it is interlaced or uses an unknown method');
  }
  return height * (1 + Math.ceil((width * samples * depth) / 8));
}

/** The pixel data inflated, refused unless it is exactly as long as the header means. */
function inflatePixels(data: Buffer, expected: number): Buffer {
  let pixels: Buffer;
  try {
    // One byte over is enough to know the file lies; the limit stops a decompression bomb.
    pixels = inflateSync(data, { maxOutputLength: expected + 1 });
  } catch {
    throw stampImageInvalid('its pixels cannot be read or are more than its size says');
  }
  if (pixels.length !== expected) throw stampImageInvalid('its pixels do not match its size');
  return pixels;
}

/**
 * The image written again from what is drawn, after every part a decoder would open has been
 * bounded: one header, within the limits, and one pixel chunk made here from data of exactly the
 * length that header means. The decoder never reads the sender's chunks, so it cannot read them
 * differently from this check.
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
  if (rest.some((chunk) => isCritical(chunk.type) && !KNOWN.has(chunk.type))) {
    throw stampImageInvalid('it needs something unknown to be drawn');
  }
  if (header.data.readUInt8(9) === PALETTE && !rest.some((chunk) => chunk.type === 'PLTE')) {
    throw stampImageInvalid('it has no palette');
  }
  const data = chunks.filter((chunk) => chunk.type === 'IDAT').map((chunk) => chunk.data);
  if (data.length === 0) throw stampImageInvalid('it has no pixels');
  const pixels = inflatePixels(Buffer.concat(data), pixelBytes(header.data));
  const drawn: Chunk[] = [
    header,
    ...rest.filter((chunk) => chunk.type === 'PLTE' || chunk.type === 'tRNS'),
    { type: 'IDAT', data: deflateSync(pixels, { level: 9 }) },
    { type: 'IEND', data: Buffer.alloc(0) },
  ];
  const clean = Buffer.concat([SIGNATURE, ...drawn.map(framed)]);
  if (clean.length > MAX_STAMP_IMAGE_BYTES) throw stampImageInvalid('it is too large');
  return clean;
}
