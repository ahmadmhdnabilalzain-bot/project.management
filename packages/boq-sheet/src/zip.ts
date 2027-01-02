/**
 * The named parts of a ZIP container, unpacked under a bound that holds whatever the archive says
 * about itself: the entries are counted, a part is unpacked only when asked for, and unpacking
 * stops at the bytes that are left, not at the size the entry declares.
 */
import { inflateRawSync } from 'node:zlib';
import { SheetError } from './errors.js';

/** A workbook has tens of entries. */
const MAX_ENTRIES = 1000;
/** All parts read from one file, unpacked. */
const MAX_UNPACKED_BYTES = 16 * 1024 * 1024;

const END_RECORD = 0x06054b50;
const DIRECTORY_RECORD = 0x02014b50;
const LOCAL_HEADER = 0x04034b50;
const STORED = 0;
const DEFLATED = 8;

interface Entry {
  readonly method: number;
  readonly packedSize: number;
  readonly headerAt: number;
}

/** A reference outside the file throws `RangeError`, which the caller reports as no workbook. */
function directoryOf(file: Buffer): ReadonlyMap<string, Entry> {
  let end = file.length - 22;
  while (end >= 0 && file.readUInt32LE(end) !== END_RECORD) end -= 1;
  if (end < 0) throw new SheetError('NOT_A_WORKBOOK');
  const count = file.readUInt16LE(end + 10);
  if (count > MAX_ENTRIES) throw new SheetError('TOO_LARGE');
  const entries = new Map<string, Entry>();
  let at = file.readUInt32LE(end + 16);
  for (let index = 0; index < count; index += 1) {
    if (file.readUInt32LE(at) !== DIRECTORY_RECORD) throw new SheetError('NOT_A_WORKBOOK');
    const nameEnd = at + 46 + file.readUInt16LE(at + 28);
    const name = file.toString('utf8', at + 46, nameEnd);
    // Two entries of one name have no one meaning.
    if (entries.has(name)) throw new SheetError('NOT_A_WORKBOOK');
    entries.set(name, {
      method: file.readUInt16LE(at + 10),
      packedSize: file.readUInt32LE(at + 20),
      headerAt: file.readUInt32LE(at + 42),
    });
    at = nameEnd + file.readUInt16LE(at + 30) + file.readUInt16LE(at + 32);
  }
  return entries;
}

function packedBytes(file: Buffer, { headerAt, packedSize }: Entry): Buffer {
  if (file.readUInt32LE(headerAt) !== LOCAL_HEADER) throw new SheetError('NOT_A_WORKBOOK');
  const start = headerAt + 30 + file.readUInt16LE(headerAt + 26) + file.readUInt16LE(headerAt + 28);
  if (start + packedSize > file.length) throw new SheetError('NOT_A_WORKBOOK');
  return file.subarray(start, start + packedSize);
}

function unpacked(method: number, packed: Buffer, room: number): Buffer {
  if (method === STORED) {
    if (packed.length > room) throw new SheetError('TOO_LARGE');
    return packed;
  }
  if (method !== DEFLATED || room === 0) {
    throw new SheetError(room === 0 ? 'TOO_LARGE' : 'NOT_A_WORKBOOK');
  }
  try {
    return inflateRawSync(packed, { maxOutputLength: room });
  } catch (cause) {
    if (cause instanceof RangeError) throw new SheetError('TOO_LARGE', undefined, { cause });
    throw cause;
  }
}

/** Reads a part as text, or `undefined` when the archive has none of that name. */
export type Parts = (name: string) => string | undefined;

export function openZip(bytes: Uint8Array): Parts {
  const file = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const entries = directoryOf(file);
  let room = MAX_UNPACKED_BYTES;
  return (name) => {
    const entry = entries.get(name);
    if (entry === undefined) return undefined;
    const part = unpacked(entry.method, packedBytes(file, entry), room);
    room -= part.length;
    return part.toString('utf8');
  };
}
