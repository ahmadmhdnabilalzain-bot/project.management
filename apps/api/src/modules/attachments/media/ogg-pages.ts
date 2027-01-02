/**
 * The pages of an Ogg file (RFC 3533). A page is read only if it is whole, states version 0 and
 * carries the checksum of what it holds.
 */
import { UnreadableMediaError } from './iso-boxes.js';

const HEADER_BYTES = 27;
const CHECKSUM_AT = 22;

const TABLE = Uint32Array.from({ length: 256 }, (_, index) => {
  let value = index << 24;
  for (let bit = 0; bit < 8; bit += 1) {
    value = value & 0x8000_0000 ? (value << 1) ^ 0x04c1_1db7 : value << 1;
  }
  return value >>> 0;
});

/** The checksum of a whole page, with its own checksum field read as zero. */
export function pageChecksum(page: Uint8Array): number {
  let sum = 0;
  for (let at = 0; at < page.length; at += 1) {
    const byte = at >= CHECKSUM_AT && at < CHECKSUM_AT + 4 ? 0 : (page[at] ?? 0);
    sum = ((sum << 8) ^ (TABLE[((sum >>> 24) ^ byte) & 0xff] ?? 0)) >>> 0;
  }
  return sum;
}

export interface OggPage {
  /** The page as it lies in the file: writing to it writes to the file. */
  readonly bytes: Buffer;
  readonly continued: boolean;
  readonly first: boolean;
  readonly serial: number;
  readonly sequence: number;
  /** The pieces of packets it holds, and whether each one ends its packet. */
  readonly pieces: readonly { readonly bytes: Buffer; readonly ends: boolean }[];
}

export function pageAt(file: Buffer, start: number): OggPage {
  const table = start + HEADER_BYTES;
  if (table > file.length || file.toString('latin1', start, start + 4) !== 'OggS') {
    throw new UnreadableMediaError();
  }
  const segments = file.readUInt8(start + 26);
  let at = table + segments;
  if (at > file.length || file.readUInt8(start + 4) !== 0) throw new UnreadableMediaError();

  const pieces: { bytes: Buffer; ends: boolean }[] = [];
  let from = at;
  for (let index = 0; index < segments; index += 1) {
    const length = file.readUInt8(table + index);
    at += length;
    if (at > file.length) throw new UnreadableMediaError();
    // A length under 255 ends a packet; so does the last one of the page, but only for this page.
    if (length < 255 || index === segments - 1) {
      pieces.push({ bytes: file.subarray(from, at), ends: length < 255 });
      from = at;
    }
  }
  const bytes = file.subarray(start, at);
  if (pageChecksum(bytes) !== bytes.readUInt32LE(CHECKSUM_AT)) throw new UnreadableMediaError();
  const flags = file.readUInt8(start + 5);
  return {
    bytes,
    continued: (flags & 1) !== 0,
    first: (flags & 2) !== 0,
    serial: file.readUInt32LE(start + 14),
    sequence: file.readUInt32LE(start + 18),
    pieces,
  };
}

/** Writes the checksum of a page that was changed. */
export function seal(page: OggPage): void {
  page.bytes.writeUInt32LE(pageChecksum(page.bytes), CHECKSUM_AT);
}
