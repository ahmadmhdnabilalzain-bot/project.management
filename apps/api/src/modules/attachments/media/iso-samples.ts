/** Where the samples of one track lie, by its sample table, so that they can be emptied. */
import {
  childOf,
  childrenOf,
  erase,
  read32,
  read64,
  UnreadableMediaError,
  type Box,
} from './iso-boxes.js';

/** The length of each sample: one figure for all, or a table. */
function sampleSizes(file: Buffer, stsz: Box) {
  const fixed = read32(file, stsz, 4);
  const count = read32(file, stsz, 8);
  // A table must really be there, so that a made-up count cannot keep the server busy.
  if (fixed === 0 && count * 4 > stsz.end - stsz.body - 12) throw new UnreadableMediaError();
  return {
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
  if (count * width > table.end - table.body - 8) throw new UnreadableMediaError();
  return Array.from({ length: count }, (_, i) =>
    wide ? read64(file, table, 8 + i * width) : read32(file, table, 8 + i * width),
  );
}

/** Zeroes every sample of the track. Says whether the file changed. */
export function eraseSamples(file: Buffer, stbl: Box, mediaData: readonly Box[]): boolean {
  const sizes = sampleSizes(file, childOf(file, stbl, 'stsz'));
  const offsets = chunkOffsets(file, stbl);
  const stsc = childOf(file, stbl, 'stsc');
  const runs = read32(file, stsc, 4);
  if (runs * 12 > stsc.end - stsc.body - 8) throw new UnreadableMediaError();

  let changed = false;
  let sample = 0;
  let run = 0;
  offsets.forEach((offset, chunk) => {
    // `stsc` says from which chunk (counted from one) a number of samples per chunk holds.
    while (run + 1 < runs && read32(file, stsc, 8 + (run + 1) * 12) <= chunk + 1) run += 1;
    const inChunk = runs === 0 ? 0 : read32(file, stsc, 12 + run * 12);
    const length = sizes.lengthOf(sample, inChunk);
    sample += inChunk;
    if (length === 0) return;
    const held = mediaData.some((box) => offset >= box.body && offset + length <= box.end);
    if (!held) throw new UnreadableMediaError();
    changed = erase(file, offset, offset + length) || changed;
  });
  return changed;
}
