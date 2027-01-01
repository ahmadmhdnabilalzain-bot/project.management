/** Reading and blanking the boxes of an ISO base media file, without moving a byte. */

/** The file cannot be read as this format; it is refused rather than passed unchecked. */
export class UnreadableMediaError extends Error {
  constructor() {
    super('The media file cannot be read.');
    this.name = 'UnreadableMediaError';
  }
}

export interface Box {
  readonly type: string;
  readonly start: number;
  readonly body: number;
  readonly end: number;
}

/** Far above what a recording holds; keeps a file of tiny boxes from filling the memory. */
const MAX_BOXES = 4096;

/** The boxes between two places. They must fill it exactly, so nothing can hide between them. */
export function boxesIn(file: Buffer, from: number, to: number): Box[] {
  const found: Box[] = [];
  for (let start = from; start < to;) {
    if (found.length >= MAX_BOXES || to - start < 8) throw new UnreadableMediaError();
    let size = file.readUInt32BE(start);
    let header = 8;
    if (size === 1) {
      if (to - start < 16) throw new UnreadableMediaError();
      size = Number(file.readBigUInt64BE(start + 8));
      header = 16;
    } else if (size === 0) {
      size = to - start;
    }
    if (size < header || size > to - start) throw new UnreadableMediaError();
    const type = file.toString('latin1', start + 4, start + 8);
    found.push({ type, start, body: start + header, end: start + size });
    start += size;
  }
  return found;
}

export const childrenOf = (file: Buffer, box: Box): Box[] => boxesIn(file, box.body, box.end);

/** The one child of a type: with two, the checks could read one and a player the other. */
export function childOf(file: Buffer, box: Box, type: string): Box {
  const [child, ...others] = childrenOf(file, box).filter((one) => one.type === type);
  if (child === undefined || others.length > 0) throw new UnreadableMediaError();
  return child;
}

export function read32(file: Buffer, box: Box, at: number): number {
  if (at < 0 || box.body + at + 4 > box.end) throw new UnreadableMediaError();
  return file.readUInt32BE(box.body + at);
}

export function read64(file: Buffer, box: Box, at: number): number {
  return read32(file, box, at) * 2 ** 32 + read32(file, box, at + 4);
}

/** Zeroes a range; says whether anything in it was not zero already. */
export function erase(file: Buffer, from: number, to: number): boolean {
  const range = file.subarray(from, to);
  const held = range.some((byte) => byte !== 0);
  range.fill(0);
  return held;
}

/** Turns a box into empty space of the same length. Says whether the file changed. */
export function blank(file: Buffer, box: Box): boolean {
  const renamed = box.type !== 'free' && box.type !== 'skip';
  if (renamed) file.write('free', box.start + 4, 'latin1');
  const erased = erase(file, box.body, box.end);
  return renamed || erased;
}
