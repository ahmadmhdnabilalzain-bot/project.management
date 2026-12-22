/**
 * Where an image written into a content stream (`BI … ID … EI`) ends. A viewer that finds
 * another end than we do would run the rest as drawing instructions, so an image whose end can
 * be read two ways is refused. Viewers look for the end in three ways: by the size of the
 * picture, by the encoding's own end, and by searching for `EI`.
 */
import { inflateSync } from 'node:zlib';
import { OverlayError } from './errors.js';
import { endOfDictionary, type Entries, isSpace, isRegular } from './syntax.js';

const unsafe = (cause?: unknown) => new OverlayError('SOURCE_UNSAFE_CONTENT', { cause });
const MAX_UNPACKED = 64 * 1024 * 1024;
const COMPONENTS: Readonly<Record<string, number>> = {
  '/G': 1,
  '/DeviceGray': 1,
  '/CalGray': 1,
  '/RGB': 3,
  '/DeviceRGB': 3,
  '/CMYK': 4,
  '/DeviceCMYK': 4,
};

/** A key by its short and long name. Both at once are refused: viewers differ on which wins. */
function entry(entries: Entries, short: string, long: string): string | undefined {
  if (entries.has(short) && entries.has(long)) throw unsafe();
  return entries.get(short) ?? entries.get(long);
}

const whole = (value: string | undefined): number => {
  if (value === undefined || !/^\d{1,7}$/.test(value)) throw unsafe();
  return Number(value);
};

function componentsOf(space: string): number | undefined {
  if (space.startsWith('[')) return /^\[\s*\/(I|Indexed)\b/.test(space) ? 1 : undefined;
  return COMPONENTS[space];
}

/** The bytes that the picture takes undecoded; `undefined` when the image does not say. */
function plainLength(entries: Entries): number | undefined {
  const width = whole(entry(entries, '/W', '/Width'));
  const height = whole(entry(entries, '/H', '/Height'));
  if (entry(entries, '/IM', '/ImageMask') === 'true') return Math.ceil(width / 8) * height;
  // A colour space of the resources: how many bytes a dot takes is not said here.
  const components = componentsOf(entry(entries, '/CS', '/ColorSpace') ?? '');
  if (components === undefined) return undefined;
  const bits = whole(entry(entries, '/BPC', '/BitsPerComponent'));
  return Math.ceil((width * components * bits) / 8) * height;
}

/** The position after the marker that ends a text encoding. */
function after(bytes: Uint8Array, from: number, marker: string): number {
  const at = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.length).indexOf(marker, from);
  if (at === -1) throw unsafe();
  return at + marker.length;
}

function inflated(bytes: Uint8Array): { consumed: number; length: number } {
  try {
    const options = { info: true, maxOutputLength: MAX_UNPACKED };
    const unpacked = inflateSync(bytes, options) as unknown as {
      buffer: Buffer;
      engine: { bytesWritten: number };
    };
    return { consumed: unpacked.engine.bytesWritten, length: unpacked.buffer.length };
  } catch (cause) {
    throw unsafe(cause);
  }
}

const startsEnd = (bytes: Uint8Array, at: number): boolean =>
  bytes[at] === 0x45 && bytes[at + 1] === 0x49;
/** `EI` followed by a space or a delimiter. */
const endsAt = (bytes: Uint8Array, at: number): boolean =>
  startsEnd(bytes, at) && !isRegular(bytes[at + 2]);

function firstEnd(bytes: Uint8Array, from: number): number {
  for (let at = from; at < bytes.length; at += 1) if (endsAt(bytes, at)) return at;
  throw unsafe();
}

interface Data {
  readonly stop: number;
  /** The data is the picture and no more, so a viewer that reads by size reads all of it. */
  readonly exact: boolean;
}

function dataOf(bytes: Uint8Array, from: number, entries: Entries): Data {
  const given = entry(entries, '/L', '/Length');
  const filter = entry(entries, '/F', '/Filter');
  if (filter === undefined) {
    const length = plainLength(entries);
    if (length === undefined || (given !== undefined && whole(given) !== length)) throw unsafe();
    return { stop: from + length, exact: true };
  }
  if (given !== undefined) return { stop: from + whole(given), exact: false };
  switch (/\/\w+/.exec(filter)?.[0]) {
    case '/AHx':
    case '/ASCIIHexDecode':
      return { stop: after(bytes, from, '>'), exact: false };
    case '/A85':
    case '/ASCII85Decode':
      return { stop: after(bytes, from, '~>'), exact: false };
    case '/Fl':
    case '/FlateDecode': {
      const { consumed, length } = inflated(bytes.subarray(from));
      const plain = !filter.startsWith('[') && entry(entries, '/DP', '/DecodeParms') === undefined;
      return { stop: from + consumed, exact: plain && length === plainLength(entries) };
    }
    default:
      return { stop: firstEnd(bytes, from), exact: false };
  }
}

/** The position after the `EI` of the image whose `BI` ends at `from`. */
export function endOfInlineImage(bytes: Uint8Array, from: number): number {
  const { entries, end } = endOfDictionary(bytes, from, 'ID');
  // Exactly one white-space byte stands between `ID` and the data.
  if (!isSpace(bytes[end])) throw unsafe();
  const data = end + 1;
  const { stop, exact } = dataOf(bytes, data, entries);
  if (stop > bytes.length) throw unsafe();
  for (let at = data; at < stop; at += 1) {
    // Where the data is longer than the picture, the lax search for the two letters counts.
    if (exact ? endsAt(bytes, at) : startsEnd(bytes, at)) throw unsafe();
  }
  let at = stop;
  while (isSpace(bytes[at])) at += 1;
  if (!endsAt(bytes, at)) throw unsafe();
  return at + 2;
}
