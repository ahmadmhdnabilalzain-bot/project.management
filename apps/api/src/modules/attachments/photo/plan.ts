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
}

/** Far above what a camera writes; keeps a file of tiny parts from filling the memory. */
export const MAX_PARTS = 4096;

export function need(condition: boolean): asserts condition {
  if (!condition) throw new UnreadablePhotoError();
}

export const holds = (file: Buffer, at: number, text: string): boolean =>
  file.toString('latin1', at, at + text.length) === text;
