/**
 * Whether a file is a recording, whatever its sender called it. A phone video declared as another
 * type would otherwise be stored with the place it was taken.
 */

/** Enough to read the first box: its size, its name and the format `ftyp` names. */
export const SNIFF_BYTES = 12;

/** The same container holds still pictures; these formats are not recordings. */
const PICTURE_BRANDS: ReadonlySet<string> = new Set(
  'heic heix heim heis hevc hevx mif1 msf1 avif avis'.split(' '),
);

/** What a QuickTime file may begin with beside `ftyp`. */
const FIRST_BOXES: ReadonlySet<string> = new Set(['moov', 'mdat', 'wide', 'free', 'skip']);

export function looksLikeRecording(start: Uint8Array, sizeBytes: number): boolean {
  if (start.length < SNIFF_BYTES) return false;
  const head = Buffer.from(start.buffer, start.byteOffset, SNIFF_BYTES);
  if (head.toString('latin1', 0, 4) === 'OggS') return true;
  const size = head.readUInt32BE(0);
  // Text that happens to spell a box name states a size far beyond the file.
  if (size !== 0 && size !== 1 && (size < 8 || size > sizeBytes)) return false;
  const type = head.toString('latin1', 4, 8);
  if (type === 'ftyp') return !PICTURE_BRANDS.has(head.toString('latin1', 8, 12));
  return FIRST_BOXES.has(type);
}
