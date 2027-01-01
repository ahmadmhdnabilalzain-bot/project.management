/** Where each item of a HEIF file (HEIC, AVIF) lies: the `iinf` and `iloc` tables of `meta`. */
import { childOf, childrenOf, type Box, type Range } from '../media/iso-boxes.js';
import { MAX_PARTS, need } from './plan.js';

interface Cursor {
  /** The next unsigned number of this many bytes; none reads as zero. */
  readonly take: (bytes: number) => number;
  readonly word: () => string;
}

function cursor(file: Buffer, box: Box): Cursor {
  let at = box.body;
  const take = (bytes: number) => {
    need(at + bytes <= box.end);
    let value = 0;
    for (let i = 0; i < bytes; i += 1) value = value * 256 + (file[at + i] ?? 0);
    at += bytes;
    return value;
  };
  return {
    take,
    word: () => {
      const end = at + 4;
      take(4);
      return file.toString('latin1', end - 4, end);
    },
  };
}

/** The items that hold camera data or XMP, by their number. */
export function describedItems(file: Buffer, meta: Box): Map<number, 'exif' | 'text'> {
  const iinf = childOf(file, meta, 'iinf');
  const version = cursor(file, iinf).take(1);
  const table = { ...iinf, body: iinf.body + 4 + (version === 0 ? 2 : 4) };
  const entries = childrenOf(file, table);
  const found = new Map<number, 'exif' | 'text'>();
  for (const entry of entries.filter((box) => box.type === 'infe')) {
    const read = cursor(file, entry);
    const entryVersion = read.take(1);
    read.take(3);
    need(entryVersion === 2 || entryVersion === 3);
    const id = read.take(entryVersion === 2 ? 2 : 4);
    read.take(2);
    const type = read.word();
    if (type === 'Exif') found.set(id, 'exif');
    if (type === 'mime') found.set(id, 'text');
  }
  return found;
}

export interface Located {
  readonly id: number;
  /** In the file, whatever table they were stated in. */
  readonly ranges: readonly Range[];
}

export function locatedItems(
  file: Buffer,
  meta: Box,
  wanted: ReadonlyMap<number, unknown>,
): Located[] {
  const inner = childrenOf(file, { ...meta, body: meta.body + 4 });
  const idat = inner.find((box) => box.type === 'idat');
  const read = cursor(file, childOf(file, { ...meta, body: meta.body + 4 }, 'iloc'));
  const version = read.take(1);
  read.take(3);
  need(version <= 2);
  const sizes = read.take(2);
  const [offsetSize, lengthSize, baseSize, indexSize] = [
    sizes >> 12,
    (sizes >> 8) & 15,
    (sizes >> 4) & 15,
    version === 0 ? 0 : sizes & 15,
  ];
  const idSize = version < 2 ? 2 : 4;
  const count = read.take(idSize);
  need(count <= MAX_PARTS);
  // Counted over all items: each may state thousands of extents of no width at all.
  let extentsRead = 0;
  return Array.from({ length: count }, () => {
    const id = read.take(idSize);
    const method = version === 0 ? 0 : read.take(2) & 15;
    // Method 2 builds an item out of other items; those are listed themselves.
    const start = method === 1 ? idat?.body : 0;
    need(method <= 2 && start !== undefined);
    read.take(2);
    const base = read.take(baseSize);
    const extents = read.take(2);
    extentsRead += extents;
    need(extentsRead <= MAX_PARTS);
    const ranges = Array.from({ length: extents }, () => {
      read.take(indexSize);
      const from = start + base + read.take(offsetSize);
      const length = read.take(lengthSize);
      need(from + length <= file.length);
      return { from, to: from + length };
    });
    return { id, ranges: method === 2 ? [] : ranges };
  }).filter((item) => wanted.has(item.id));
}
