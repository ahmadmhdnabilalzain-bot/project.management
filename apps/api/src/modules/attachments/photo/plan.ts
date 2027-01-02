/**
 * What a photo reader found to remove. Readers only note places; the zeroing is done afterwards,
 * in slices, and checksums that cover the zeroed bytes are written last.
 */
import type { Range } from '../media/iso-boxes.js';

/** The file cannot be read as its format; it is refused rather than passed unchecked. */
export class UnreadablePhotoError extends Error {
  constructor() {
    super('The photo cannot be read.');
    this.name = 'UnreadablePhotoError';
  }
}

export interface Plan {
  readonly toEmpty: Range[];
  /** Run once the ranges are zero. */
  readonly after: (() => void)[];
  /** The reader already changed a byte of its own. */
  changed: boolean;
  /** Blocks of camera data read so far; see `exif-gps.ts`. */
  cameraBlocks: number;
}

/** Far above what a camera writes; keeps a file of tiny parts from filling the memory. */
export const MAX_PARTS = 4096;

export function need(condition: boolean): asserts condition {
  if (!condition) throw new UnreadablePhotoError();
}

/** Every range goes through here, so no file can make a reader collect without end. */
export function toEmpty(plan: Plan, from: number, to: number): void {
  need(plan.toEmpty.length < MAX_PARTS);
  plan.toEmpty.push({ from, to });
}

export const holds = (file: Buffer, at: number, text: string): boolean =>
  file.toString('latin1', at, at + text.length) === text;
