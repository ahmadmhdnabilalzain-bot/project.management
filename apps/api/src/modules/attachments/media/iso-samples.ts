/** Which bytes of the media data the sample tables point to; the rest can be emptied. */
import {
  childOf,
  childrenOf,
  erase,
  read32,
  read64,
  UnreadableMediaError,
  type Box,
} from './iso-boxes.js';

/** Ten minutes of sound has about 30,000 chunks; this is far above anything recorded. */
export const MAX_CHUNKS = 200_000;

export interface Range {
  readonly from: number;
  readonly to: number;
}

/** The length of each sample: one figure for all, or a table. */
function sampleSizes(file: Buffer, stsz: Box) {
  const fixed = read32(file, stsz, 4);
  const count = read32(file, stsz, 8);
  return {
    count,
    /** The bytes of `howMany` samples from number `first`. */
    lengthOf: (first: number, howMany: number): number => {
      if (first + howMany > count) throw new UnreadableMediaError();
      if (fixed !== 0) return fixed * howMany;
      let total = 0;
      for (let i = first; i < first + howMany; i += 1) total += read32(file, stsz, 12 + i * 4);
      return total;
    },
  };
}

function chunkOffsets(file: Buffer, stbl: Box): number[] {
  const wide = childrenOf(file, stbl).some((box) => box.type === 'co64');
  const table = childOf(file, stbl, wide ? 'co64' : 'stco');
  const count = read32(file, table, 4);
  const width = wide ? 8 : 4;
  if (count > MAX_CHUNKS || count * width > table.end - table.body - 8) {
    throw new UnreadableMediaError();
  }
  return Array.from({ length: count }, (_, i) =>
    wide ? read64(file, table, 8 + i * width) : read32(file, table, 8 + i * width),
  );
}

/** Where the samples of one track lie. Every sample has to be inside the media data. */
export function sampleRanges(file: Buffer, stbl: Box, mediaData: readonly Box[]): Range[] {
  const sizes = sampleSizes(file, childOf(file, stbl, 'stsz'));
  const offsets = chunkOffsets(file, stbl);
  const stsc = childOf(file, stbl, 'stsc');
  const runs = read32(file, stsc, 4);
  if (runs * 12 > stsc.end - stsc.body - 8) throw new UnreadableMediaError();

  const ranges: Range[] = [];
  let sample = 0;
  let run = 0;
  offsets.forEach((from, chunk) => {
    // `stsc` says from which chunk (counted from one) a number of samples per chunk holds.
    while (run + 1 < runs && read32(file, stsc, 8 + (run + 1) * 12) <= chunk + 1) run += 1;
    const inChunk = runs === 0 ? 0 : read32(file, stsc, 12 + run * 12);
    const to = from + sizes.lengthOf(sample, inChunk);
    sample += inChunk;
    if (to === from) return;
    const held = mediaData.some((box) => from >= box.body && to <= box.end);
    if (!held) throw new UnreadableMediaError();
    ranges.push({ from, to });
  });
  if (sample !== sizes.count) throw new UnreadableMediaError();
  return ranges;
}

/** Zeroes the media data outside the ranges. Says whether the file changed. */
export function eraseOutside(
  file: Buffer,
  mediaData: readonly Box[],
  ranges: readonly Range[],
): boolean {
  const sorted = [...ranges].sort((a, b) => a.from - b.from);
  let changed = false;
  let next = 0;
  for (const box of mediaData) {
    let clear = box.body;
    for (let range = sorted[next]; range && range.from < box.end; range = sorted[next]) {
      if (range.from > clear) changed = erase(file, clear, range.from) || changed;
      clear = Math.max(clear, range.to);
      next += 1;
    }
    if (box.end > clear) changed = erase(file, clear, box.end) || changed;
  }
  return changed;
}
