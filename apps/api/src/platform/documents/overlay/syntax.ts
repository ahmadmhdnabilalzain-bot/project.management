/** The smallest pieces of a content stream: characters, strings and values. */
import { OverlayError } from './errors.js';

const SPACE = new Set([0, 9, 10, 12, 13, 32]);
const DELIMITERS = new Set<number>(Buffer.from('()<>[]{}/%', 'latin1'));

export const unsafe = () => new OverlayError('SOURCE_UNSAFE_CONTENT');
export const isSpace = (byte: number | undefined): boolean => byte !== undefined && SPACE.has(byte);
export const isDelimiter = (byte: number): boolean => DELIMITERS.has(byte);
export const isRegular = (byte: number | undefined): boolean =>
  byte !== undefined && !SPACE.has(byte) && !DELIMITERS.has(byte);

export const text = (bytes: Uint8Array, from: number, end: number): string =>
  Buffer.from(bytes.buffer, bytes.byteOffset + from, end - from).toString('latin1');

/** The position after the string that opens at `from`. */
export function endOfString(bytes: Uint8Array, from: number): number {
  let depth = 0;
  for (let i = from; i < bytes.length; i += 1) {
    const byte = bytes[i];
    if (byte === 0x5c) i += 1;
    else if (byte === 0x28) depth += 1;
    else if (byte === 0x29 && (depth -= 1) === 0) return i + 1;
  }
  throw unsafe();
}

export function endOfRegular(bytes: Uint8Array, from: number): number {
  let end = from;
  while (isRegular(bytes[end])) end += 1;
  return end;
}

export function endOfLine(bytes: Uint8Array, from: number): number {
  let end = from;
  while (end < bytes.length && bytes[end] !== 10 && bytes[end] !== 13) end += 1;
  return end;
}

/** The position after the value at `from`: a name, a word, a string, a list or a dictionary. */
function endOfValue(bytes: Uint8Array, from: number): number {
  const open: string[] = [];
  let i = from;
  do {
    const byte = bytes[i];
    const next = bytes[i + 1];
    if (byte === undefined) throw unsafe();
    if (isSpace(byte)) i += 1;
    else if (byte === 0x28) i = endOfString(bytes, i);
    else if (byte === 0x2f) i = endOfRegular(bytes, i + 1);
    else if (byte === 0x5b || (byte === 0x3c && next === 0x3c)) {
      open.push(byte === 0x5b ? ']' : '>>');
      i += byte === 0x5b ? 1 : 2;
    } else if (byte === 0x5d || (byte === 0x3e && next === 0x3e)) {
      const bracket = byte === 0x5d ? ']' : '>>';
      if (open.pop() !== bracket) throw unsafe();
      i += bracket.length;
    } else if (byte === 0x3c) {
      const end = bytes.indexOf(0x3e, i);
      if (end === -1) throw unsafe();
      i = end + 1;
    } else if (isDelimiter(byte)) throw unsafe();
    else i = endOfRegular(bytes, i);
  } while (open.length > 0);
  return i;
}

/** Keys and values as written, such as `/W` to `8`. */
export type Entries = ReadonlyMap<string, string>;

/** Reads names and values from `from` up to the word `terminator`. */
export function endOfDictionary(
  bytes: Uint8Array,
  from: number,
  terminator: string,
): { entries: Entries; end: number } {
  const entries = new Map<string, string>();
  let i = from;
  for (;;) {
    while (isSpace(bytes[i])) i += 1;
    if (bytes[i] !== 0x2f) {
      const end = endOfRegular(bytes, i);
      if (text(bytes, i, end) !== terminator) throw unsafe();
      return { entries, end };
    }
    const keyEnd = endOfRegular(bytes, i + 1);
    let value = keyEnd;
    while (isSpace(bytes[value])) value += 1;
    const valueEnd = endOfValue(bytes, value);
    const key = text(bytes, i, keyEnd);
    // Viewers differ on which of two wins.
    if (entries.has(key)) throw unsafe();
    entries.set(key, text(bytes, value, valueEnd));
    i = valueEnd;
  }
}
