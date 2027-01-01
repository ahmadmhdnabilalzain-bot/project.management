/**
 * JPEG: camera data loses its position; the XMP, IPTC and comment segments, which can name the
 * place in words or figures, are emptied whole; and so is everything after the picture ends, where
 * phones append further pictures and short videos that carry the position again.
 */
import { setImmediate as nextTurn } from 'node:timers/promises';
import { removeExifPosition } from './exif-gps.js';
import { holds, MAX_PARTS, need, type Plan, toEmpty } from './plan.js';

const EXIF_HEADER = 'Exif\0\0';
const APP1 = 0xe1;
const APP13 = 0xed;
const COMMENT = 0xfe;
const START_OF_SCAN = 0xda;
const END_OF_IMAGE = 0xd9;

/** Restart markers and `FF 00` belong to the picture data. */
const insideScan = (marker: number) => marker === 0 || (marker >= 0xd0 && marker <= 0xd7);

/** Picture data can be made of nothing but `FF`, so the walk gives the process back. */
const HITS_PER_TURN = 100_000;
/** Cameras pad a marker with a few bytes at most. */
const MAX_PADDING = 1024;

/** `FF` bytes met so far, counted over all scans of a file: each scan alone may hold few. */
interface Walk {
  hits: number;
}

/** The place of the next marker after the picture data that starts at `from`. */
async function markerAfterScan(file: Buffer, from: number, walk: Walk): Promise<number> {
  for (let at = file.indexOf(0xff, from); at >= 0; at = file.indexOf(0xff, at + 1)) {
    const marker = file[at + 1];
    if (marker !== undefined && marker !== 0xff && !insideScan(marker)) return at;
    walk.hits += 1;
    if (walk.hits % HITS_PER_TURN === 0) await nextTurn();
  }
  need(false);
}

function readSegment(file: Buffer, marker: number, body: number, end: number, plan: Plan): void {
  if (marker === APP1 && holds(file, body, EXIF_HEADER)) {
    removeExifPosition(file, body + EXIF_HEADER.length, end, plan);
  } else if (marker === APP1 || marker === APP13 || marker === COMMENT) {
    toEmpty(plan, body, end);
  }
}

export async function readJpeg(file: Buffer, plan: Plan): Promise<void> {
  let at = 2;
  const walk: Walk = { hits: 0 };
  for (let parts = 0; ; parts += 1) {
    need(parts < MAX_PARTS && file[at] === 0xff);
    const marked = at;
    while (file[at + 1] === 0xff) {
      at += 1;
      need(at - marked <= MAX_PADDING);
    }
    const marker = file[at + 1];
    need(marker !== undefined);
    if (marker === END_OF_IMAGE) {
      toEmpty(plan, at + 2, file.length);
      return;
    }
    need(at + 4 <= file.length);
    const length = file.readUInt16BE(at + 2);
    const end = at + 2 + length;
    need(length >= 2 && end <= file.length);
    readSegment(file, marker, at + 4, end, plan);
    at = marker === START_OF_SCAN ? await markerAfterScan(file, end, walk) : end;
  }
}
