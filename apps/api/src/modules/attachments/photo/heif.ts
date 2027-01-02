/**
 * HEIC and AVIF: the camera data item loses its position, XMP items are emptied, and boxes the
 * still picture does not need become empty space.
 */
import { blank, boxesIn, childrenOf, type Box } from '../media/iso-boxes.js';
import { removeExifPosition } from './exif-gps.js';
import { describedItems, locatedItems, type Located } from './heif-items.js';
import { need, type Plan, toEmpty } from './plan.js';

const KEPT: ReadonlySet<string> = new Set(['ftyp', 'meta', 'mdat', 'free', 'skip']);

/** The camera data starts with the place of its TIFF header, counted from after that number. */
function readExifItem(file: Buffer, item: Located, plan: Plan): void {
  const [range, ...others] = item.ranges;
  need(range !== undefined && others.length === 0 && range.from + 4 <= range.to);
  const tiff = range.from + 4 + file.readUInt32BE(range.from);
  need(tiff < range.to);
  removeExifPosition(file, tiff, range.to, plan);
}

function readMeta(file: Buffer, meta: Box, plan: Plan): void {
  const described = describedItems(file, { ...meta, body: meta.body + 4 });
  for (const item of locatedItems(file, meta, described)) {
    const kind = described.get(item.id);
    if (kind === 'exif') readExifItem(file, item, plan);
    if (kind === 'text') {
      for (const range of item.ranges) {
        // No stated length means all the rest of the file, which cannot be emptied.
        need(range.to > range.from);
        toEmpty(plan, range.from, range.to);
      }
    }
    described.delete(item.id);
  }
  // Camera data that is described but not located could be anywhere.
  need(described.size === 0);
  for (const box of childrenOf(file, { ...meta, body: meta.body + 4 })) {
    if (box.type === 'uuid' || box.type === 'udta') {
      plan.changed = blank(file, box, plan.toEmpty) || plan.changed;
    }
  }
}

export function readHeif(file: Buffer, plan: Plan): void {
  const top = boxesIn(file, 0, file.length);
  const [meta, ...others] = top.filter((box) => box.type === 'meta');
  need(meta !== undefined && others.length === 0);
  readMeta(file, meta, plan);
  for (const box of top.filter((one) => !KEPT.has(one.type))) {
    plan.changed = blank(file, box, plan.toEmpty) || plan.changed;
  }
}
