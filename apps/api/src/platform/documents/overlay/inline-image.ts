/**
 * An image written into a content stream (`BI … ID … EI`). Viewers guess differently where its
 * data ends, and one that finds another end than we do would run the rest as instructions. So it
 * is written again in hexadecimal, whose end no viewer can mistake: the data has no `EI` in it
 * and closes with `>`. The data keeps its own encoding underneath.
 */
import { inflateSync } from 'node:zlib';
import { endOfDictionary, type Entries, isRegular, isSpace, unsafe } from './syntax.js';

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
/** Every key an image may have, by its short and long name. */
const KEYS: readonly (readonly [string, string?])[] = [
  ['/W', '/Width'],
  ['/H', '/Height'],
  ['/BPC', '/BitsPerComponent'],
  ['/CS', '/ColorSpace'],
  ['/IM', '/ImageMask'],
  ['/D', '/Decode'],
  ['/DP', '/DecodeParms'],
  ['/F', '/Filter'],
  ['/L', '/Length'],
  ['/I', '/Interpolate'],
  ['/Intent'],
];
const KNOWN = new Set(KEYS.flat());
/** A name written with `#` codes, which viewers do not all read alike. */
const CODED_NAME = /\/[^\s/<>()[\]{}%]*#/;

function assertPlain(entries: Entries): void {
  for (const [key, value] of entries) {
    if (!KNOWN.has(key) || CODED_NAME.test(value)) throw unsafe();
  }
  // Both at once: viewers differ on which wins.
  for (const [short, long] of KEYS) {
    if (long !== undefined && entries.has(short) && entries.has(long)) throw unsafe();
  }
}

const entry = (entries: Entries, short: string, long: string): string | undefined =>
  entries.get(short) ?? entries.get(long);

const whole = (value: string | undefined): number => {
  if (value === undefined || !/^\d{1,7}$/.test(value)) throw unsafe();
  return Number(value);
};

function componentsOf(space: string): number | undefined {
  if (space.startsWith('[')) return /^\[\s*\/(I|Indexed)\b/.test(space) ? 1 : undefined;
  return COMPONENTS[space];
}

/** The bytes of the picture undecoded; `undefined` when the image does not say. */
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

function consumedByFlate(bytes: Uint8Array): number {
  try {
    const options = { info: true, maxOutputLength: MAX_UNPACKED };
    const unpacked = inflateSync(bytes, options) as unknown as {
      engine: { bytesWritten: number };
    };
    return unpacked.engine.bytesWritten;
  } catch (cause) {
    throw Object.assign(unsafe(), { cause });
  }
}

/** `EI` followed by a space or a delimiter. */
const endsAt = (bytes: Uint8Array, at: number): boolean =>
  bytes[at] === 0x45 && bytes[at + 1] === 0x49 && !isRegular(bytes[at + 2]);

function firstEnd(bytes: Uint8Array, from: number): number {
  for (let at = from; at < bytes.length; at += 1) {
    // The white space before `EI` is not part of the data.
    if (endsAt(bytes, at)) return isSpace(bytes[at - 1]) && at > from ? at - 1 : at;
  }
  throw unsafe();
}

/** Where the data stops, as the image itself says it. */
function endOfData(bytes: Uint8Array, from: number, entries: Entries): number {
  const given = entry(entries, '/L', '/Length');
  const filter = entry(entries, '/F', '/Filter');
  if (filter === undefined) {
    const length = plainLength(entries);
    if (length === undefined) return firstEnd(bytes, from);
    if (given !== undefined && whole(given) !== length) throw unsafe();
    return from + length;
  }
  if (given !== undefined) return from + whole(given);
  switch (/\/\w+/.exec(filter)?.[0]) {
    case '/AHx':
    case '/ASCIIHexDecode':
      return after(bytes, from, '>');
    case '/A85':
    case '/ASCII85Decode':
      return after(bytes, from, '~>');
    case '/Fl':
    case '/FlateDecode':
      return from + consumedByFlate(bytes.subarray(from));
    default:
      return firstEnd(bytes, from);
  }
}

/** The entries with the hexadecimal encoding put in front of what was there. */
function inHexadecimal(entries: Entries): string {
  const filter = entry(entries, '/F', '/Filter');
  const parameters = entry(entries, '/DP', '/DecodeParms');
  const listed = (value: string) => (value.startsWith('[') ? value.slice(1, -1).trim() : value);
  const written = [...entries].filter(
    ([key]) => !['/F', '/Filter', '/DP', '/DecodeParms', '/L', '/Length'].includes(key),
  );
  written.push(['/F', filter === undefined ? '[/AHx]' : `[/AHx ${listed(filter)}]`]);
  // The parameters are listed beside the filters, and the new one has none.
  if (parameters !== undefined) written.push(['/DP', `[null ${listed(parameters)}]`]);
  return written.map(([key, value]) => `${key} ${value}`).join(' ');
}

export interface InlineImage {
  /** The position after its `EI`. */
  readonly end: number;
  /** The whole image from `BI` to `EI`, written again. */
  readonly written: Buffer;
}

/** Reads the image whose `BI` ends at `from`. */
export function readInlineImage(bytes: Uint8Array, from: number): InlineImage {
  const { entries, end } = endOfDictionary(bytes, from, 'ID');
  assertPlain(entries);
  // Exactly one white-space byte stands between `ID` and the data.
  if (!isSpace(bytes[end])) throw unsafe();
  const data = end + 1;
  const stop = endOfData(bytes, data, entries);
  if (stop > bytes.length) throw unsafe();
  let at = stop;
  while (isSpace(bytes[at])) at += 1;
  if (!endsAt(bytes, at)) throw unsafe();
  const hex = Buffer.from(bytes.subarray(data, stop)).toString('hex');
  return {
    end: at + 2,
    written: Buffer.from(`BI ${inHexadecimal(entries)} ID ${hex}> EI`, 'latin1'),
  };
}
