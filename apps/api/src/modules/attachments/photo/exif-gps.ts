/**
 * The position inside camera data (EXIF, a TIFF structure): the directory that tag 0x8825 points
 * to and its values become zero, which reads as a directory with no entry. Orientation, time and
 * camera stay, because the photo is shown and dated by them.
 */
import { need, type Plan, toEmpty } from './plan.js';

const GPS_POINTER = 0x8825;
/** Bytes per value of each TIFF type, counted from type 1. */
const TYPE_BYTES = [1, 1, 2, 4, 8, 1, 1, 2, 4, 8, 4, 8] as const;
/** A camera writes the photo's directory and its thumbnail's. */
const MAX_DIRECTORIES = 8;
const MAX_ENTRIES = 512;
/** A file has one block of camera data, now and then a second for a thumbnail. */
const MAX_CAMERA_BLOCKS = 4;

interface Tiff {
  readonly bytes: Buffer;
  /** Where the structure starts in the file; every offset inside counts from here. */
  readonly at: number;
  readonly u16: (offset: number) => number;
  readonly u32: (offset: number) => number;
}

function open(file: Buffer, from: number, to: number): Tiff {
  const bytes = file.subarray(from, to);
  const little = bytes.toString('latin1', 0, 2) === 'II';
  need(little || bytes.toString('latin1', 0, 2) === 'MM');
  const u16 = (offset: number) => {
    need(offset + 2 <= bytes.length);
    return little ? bytes.readUInt16LE(offset) : bytes.readUInt16BE(offset);
  };
  const u32 = (offset: number) => {
    need(offset + 4 <= bytes.length);
    return little ? bytes.readUInt32LE(offset) : bytes.readUInt32BE(offset);
  };
  need(u16(2) === 42);
  return { bytes, at: from, u16, u32 };
}

function entriesOf(tiff: Tiff, directory: number): number[] {
  const count = tiff.u16(directory);
  need(count <= MAX_ENTRIES && directory + 2 + count * 12 <= tiff.bytes.length);
  return Array.from({ length: count }, (_, i) => directory + 2 + i * 12);
}

function note(tiff: Tiff, plan: Plan, from: number, length: number): void {
  need(from >= 8 && from + length <= tiff.bytes.length);
  toEmpty(plan, tiff.at + from, tiff.at + from + length);
}

/** Whether the walk can go on to the directory a pointer names; a reader could not either. */
function isReadable(tiff: Tiff, directory: number): boolean {
  if (directory < 8 || directory + 2 > tiff.bytes.length) return false;
  const count = tiff.u16(directory);
  return count <= MAX_ENTRIES && directory + 2 + count * 12 <= tiff.bytes.length;
}

function removeDirectory(tiff: Tiff, plan: Plan, directory: number): void {
  const entries = entriesOf(tiff, directory);
  for (const entry of entries) {
    const size = (TYPE_BYTES[tiff.u16(entry + 2) - 1] ?? 0) * tiff.u32(entry + 4);
    // Up to four bytes stand in the entry itself and go with the directory.
    if (size > 4) note(tiff, plan, tiff.u32(entry + 8), size);
  }
  note(tiff, plan, directory, 2 + entries.length * 12);
}

export function removeExifPosition(file: Buffer, from: number, to: number, plan: Plan): void {
  need(plan.cameraBlocks < MAX_CAMERA_BLOCKS);
  plan.cameraBlocks += 1;
  const tiff = open(file, from, to);
  // Any number of entries may point at one directory; it is read once.
  const removed = new Set<number>();
  // The first directory must be readable. A later pointer some phones leave broken ends the walk.
  let directory = tiff.u32(4);
  for (let i = 0; directory !== 0; i += 1) {
    need(i < MAX_DIRECTORIES);
    const entries = entriesOf(tiff, directory);
    for (const entry of entries) {
      if (tiff.u16(entry) !== GPS_POINTER) continue;
      const position = tiff.u32(entry + 8);
      // Zero points nowhere: the photo holds no position.
      if (position !== 0 && !removed.has(position)) removeDirectory(tiff, plan, position);
      removed.add(position);
    }
    const next = directory + 2 + entries.length * 12;
    directory = next + 4 <= tiff.bytes.length ? tiff.u32(next) : 0;
    if (directory !== 0 && !isReadable(tiff, directory)) directory = 0;
  }
}
