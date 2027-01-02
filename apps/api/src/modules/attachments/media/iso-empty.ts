/**
 * Zeroes ranges of a file in place. A recording can be 100 MiB, so the work is done in slices and
 * the process is given back between them.
 */
import { setImmediate as nextTurn } from 'node:timers/promises';
import type { Range } from './iso-boxes.js';

const SLICE_BYTES = 4 * 1024 * 1024;
/** What one range costs beside its bytes, so that very many small ones give way too. */
const RANGE_COST_BYTES = 1024;
const ZEROS = Buffer.alloc(SLICE_BYTES);

/** Says whether anything in the ranges was not zero already. */
export async function empty(file: Buffer, ranges: readonly Range[]): Promise<boolean> {
  let changed = false;
  let sinceTurn = 0;
  for (const { from, to } of ranges) {
    for (let at = from; at < to; at += SLICE_BYTES) {
      const slice = file.subarray(at, Math.min(at + SLICE_BYTES, to));
      if (!slice.equals(ZEROS.subarray(0, slice.length))) {
        slice.fill(0);
        changed = true;
      }
      sinceTurn += slice.length + RANGE_COST_BYTES;
      if (sinceTurn >= SLICE_BYTES) {
        sinceTurn = 0;
        await nextTurn();
      }
    }
  }
  return changed;
}
