/**
 * PNG: camera data loses its position, the text chunks (where XMP is kept) are emptied, and so is
 * anything after the end of the picture. A chunk that changed gets its checksum again.
 */
import { crc32 } from 'node:zlib';
import { removeExifPosition } from './exif-gps.js';
import { MAX_PARTS, need, type Plan } from './plan.js';

const TEXT_CHUNKS: ReadonlySet<string> = new Set(['tEXt', 'zTXt', 'iTXt']);
export const PNG_SIGNATURE = Buffer.from('89504e470d0a1a0a', 'hex');

const rewriteChecksum = (file: Buffer, typeAt: number, end: number) => () => {
  file.writeUInt32BE(crc32(file.subarray(typeAt, end)), end);
};

export function readPng(file: Buffer, plan: Plan): void {
  let at = PNG_SIGNATURE.length;
  for (let parts = 0; ; parts += 1) {
    need(parts < MAX_PARTS && at + 12 <= file.length);
    const body = at + 8;
    const end = body + file.readUInt32BE(at);
    need(end + 4 <= file.length);
    const type = file.toString('latin1', at + 4, body);
    if (type === 'eXIf') removeExifPosition(file, body, end, plan);
    if (TEXT_CHUNKS.has(type)) plan.toEmpty.push({ from: body, to: end });
    if (type === 'eXIf' || TEXT_CHUNKS.has(type)) {
      plan.after.push(rewriteChecksum(file, at + 4, end));
    }
    at = end + 4;
    if (type === 'IEND') {
      plan.toEmpty.push({ from: at, to: file.length });
      return;
    }
  }
}
