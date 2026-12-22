/**
 * A picture that must be a whole PNG: every chunk intact, the pixels its header promises and
 * nothing after the end. A renderer shows a broken picture as an empty box, silently, and on a
 * stamp that is a signature of nothing.
 */
import { crc32, inflateSync } from 'node:zlib';
import { fits, rasterImage } from './image.js';

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** Channels and allowed bit depths of each colour type. */
const COLOUR_TYPES: Readonly<Record<number, readonly [number, readonly number[]]>> = {
  0: [1, [1, 2, 4, 8, 16]],
  2: [3, [8, 16]],
  3: [1, [1, 2, 4, 8]],
  4: [2, [8, 16]],
  6: [4, [8, 16]],
};

interface Chunk {
  readonly type: string;
  readonly data: Buffer;
}

/** The chunks up to and including `IEND`, or nothing when one is damaged or bytes are left. */
function readChunks(png: Buffer): Chunk[] | undefined {
  if (!png.subarray(0, SIGNATURE.length).equals(SIGNATURE)) return undefined;
  const chunks: Chunk[] = [];
  let offset = SIGNATURE.length;
  while (offset + 12 <= png.length) {
    const length = png.readUInt32BE(offset);
    const end = offset + 8 + length;
    if (end + 4 > png.length) return undefined;
    if (crc32(png.subarray(offset + 4, end)) !== png.readUInt32BE(end)) return undefined;
    const type = png.toString('ascii', offset + 4, offset + 8);
    chunks.push({ type, data: png.subarray(offset + 8, end) });
    offset = end + 4;
    if (type === 'IEND') return offset === png.length ? chunks : undefined;
  }
  return undefined;
}

/** Bytes of the unpacked picture: one filter byte and the packed pixels of each line. */
function rawSize(header: Buffer): number | undefined {
  if (header.length !== 13) return undefined;
  const [depth = 0, colour = -1, compression, filter, interlace] = header.subarray(8);
  const [channels, depths] = COLOUR_TYPES[colour] ?? [0, []];
  if (!depths.includes(depth) || compression !== 0 || filter !== 0 || interlace !== 0) {
    return undefined;
  }
  const width = header.readUInt32BE(0);
  const height = header.readUInt32BE(4);
  // Checked again here: this figure bounds the unpacking, so it never rests on another check.
  if (!fits(width) || !fits(height)) return undefined;
  return height * (1 + Math.ceil((width * channels * depth) / 8));
}

function isWholePng(bytes: Uint8Array): boolean {
  const chunks = readChunks(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength));
  const header = chunks?.[0];
  if (chunks === undefined || header?.type !== 'IHDR') return false;
  const size = rawSize(header.data);
  const pixels = chunks.filter(({ type }) => type === 'IDAT');
  if (size === undefined || pixels.length === 0) return false;
  try {
    const packed = Buffer.concat(pixels.map(({ data }) => data));
    // The bound stops a small file that unpacks to far more than its header promises.
    return inflateSync(packed, { maxOutputLength: size + 1 }).length === size;
  } catch {
    // Not a picture: the caller reports it as invalid input.
    return false;
  }
}

/** Interlaced pictures are refused too: no stamp needs one, and their size is another sum. */
export const wholePng = rasterImage.refine(
  isWholePng,
  'The picture must be a complete PNG that is not interlaced',
);
