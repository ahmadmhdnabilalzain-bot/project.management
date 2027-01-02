/**
 * The named files of a zip archive, unpacked within a budget. Only what an Office file needs: no
 * zip64, no encryption, stored or deflated entries. Runs only inside the text process.
 */
import { inflateRawSync } from 'node:zlib';

const END = 0x06054b50;
const CENTRAL = 0x02014b50;
const LOCAL = 0x04034b50;
const END_BYTES = 22;
const MAX_COMMENT = 0xffff;
const STORED = 0;
const DEFLATED = 8;

/** The archive is not what it says it is. The name is what the process answers with. */
export class FormatError extends Error {
  override readonly name = 'FormatError';
}

/** The archive unpacks to more than is read. */
export class UnpackedTooLargeError extends Error {
  override readonly name = 'UnpackedTooLargeError';
}

interface Entry {
  readonly name: string;
  readonly method: number;
  readonly packed: number;
  readonly offset: number;
}

/** Where the directory is listed: at the end, before a comment of any length. */
function endOf(zip: Buffer): number {
  const from = Math.max(0, zip.length - END_BYTES - MAX_COMMENT);
  for (let at = zip.length - END_BYTES; at >= from; at -= 1) {
    if (zip.readUInt32LE(at) === END) return at;
  }
  throw new FormatError('No directory.');
}

function entriesOf(zip: Buffer): Entry[] {
  const end = endOf(zip);
  const count = zip.readUInt16LE(end + 10);
  let at = zip.readUInt32LE(end + 16);
  const entries: Entry[] = [];
  for (let n = 0; n < count; n += 1) {
    if (zip.readUInt32LE(at) !== CENTRAL) throw new FormatError('Not a directory entry.');
    const nameLength = zip.readUInt16LE(at + 28);
    entries.push({
      name: zip.toString('utf8', at + 46, at + 46 + nameLength),
      method: zip.readUInt16LE(at + 10),
      packed: zip.readUInt32LE(at + 20),
      offset: zip.readUInt32LE(at + 42),
    });
    at += 46 + nameLength + zip.readUInt16LE(at + 30) + zip.readUInt16LE(at + 32);
  }
  return entries;
}

function unpack(zip: Buffer, { method, packed, offset }: Entry, budget: number): Buffer {
  if (zip.readUInt32LE(offset) !== LOCAL) throw new FormatError('Not a file entry.');
  const start = offset + 30 + zip.readUInt16LE(offset + 26) + zip.readUInt16LE(offset + 28);
  if (start + packed > zip.length) throw new FormatError('Cut short.');
  const data = zip.subarray(start, start + packed);
  if (method === STORED) {
    if (data.length > budget) throw new UnpackedTooLargeError();
    return data;
  }
  if (method !== DEFLATED) throw new FormatError('An unknown way of packing.');
  try {
    return inflateRawSync(data, { maxOutputLength: Math.max(1, budget) });
  } catch (error) {
    const tooLarge = (error as NodeJS.ErrnoException).code === 'ERR_BUFFER_TOO_LARGE';
    throw tooLarge ? new UnpackedTooLargeError() : new FormatError('Broken data.');
  }
}

/** The files whose names `wanted` accepts, in the order of their names. */
export function unzip(
  source: Uint8Array,
  wanted: (name: string) => boolean,
  maxBytes: number,
): readonly Buffer[] {
  const zip = Buffer.from(source.buffer, source.byteOffset, source.byteLength);
  try {
    let left = maxBytes;
    return entriesOf(zip)
      .filter(({ name }) => wanted(name))
      .sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true }))
      .map((entry) => {
        const file = unpack(zip, entry, left);
        left -= file.length;
        return file;
      });
  } catch (error) {
    // A length that points outside the file.
    if (error instanceof RangeError) throw new FormatError('Broken archive.');
    throw error;
  }
}
