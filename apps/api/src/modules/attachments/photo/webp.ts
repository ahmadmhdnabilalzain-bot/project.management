/**
 * WebP: camera data loses its position, the XMP chunk is emptied, and so is anything after the
 * file's stated end.
 */
import { removeExifPosition } from './exif-gps.js';
import { holds, MAX_PARTS, need, type Plan } from './plan.js';

export function readWebp(file: Buffer, plan: Plan): void {
  const total = 8 + file.readUInt32LE(4);
  need(total <= file.length);
  let at = 12;
  for (let parts = 0; at < total; parts += 1) {
    need(parts < MAX_PARTS && at + 8 <= total);
    const body = at + 8;
    const end = body + file.readUInt32LE(at + 4);
    need(end <= total);
    if (holds(file, at, 'EXIF')) {
      const skip = holds(file, body, 'Exif\0\0') ? 6 : 0;
      removeExifPosition(file, body + skip, end, plan);
    } else if (holds(file, at, 'XMP ')) {
      plan.toEmpty.push({ from: body, to: end });
    }
    // Chunks start on even places.
    at = end + ((end - body) % 2);
  }
  plan.toEmpty.push({ from: total, to: file.length });
}
