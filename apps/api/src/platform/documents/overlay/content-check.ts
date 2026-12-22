/**
 * Whether a content stream can reach past itself. A viewer keeps a graphics state and marked
 * content that a stream leaves open, or lets it restore what it never saved: either can move or
 * hide what is drawn afterwards, a stamp included.
 */
import { readInlineImage } from './inline-image.js';
import {
  endOfLine,
  endOfRegular,
  endOfString,
  isDelimiter,
  isSpace,
  text,
  unsafe,
} from './syntax.js';

const OPERATORS = new Set(
  (
    'b B b* B* BDC BMC BT BX c cm CS cs d d0 d1 Do DP EMC ET EX f F f* G g gs h i j J K k l m M ' +
    'MP n q Q re RG rg ri s S SC sc SCN scn sh T* Tc Td TD Tf Tj TJ TL Tm Tr Ts Tw Tz v w W W* ' +
    'y \' "'
  ).split(' '),
);
const CLOSER = { q: 'Q', BT: 'ET', BMC: 'EMC' } as const;
type Opener = keyof typeof CLOSER;
const LITERALS = new Set(['true', 'false', 'null']);
const isDigit = (byte: number | undefined) => byte !== undefined && byte >= 0x30 && byte <= 0x39;

/**
 * Whether the word is a number. Read from the bytes: most words of a drawing are numbers, and a
 * string for each would cost more than the rest of the check.
 */
function isNumber(bytes: Uint8Array, from: number, end: number): boolean {
  let i = bytes[from] === 0x2b || bytes[from] === 0x2d ? from + 1 : from;
  let digits = 0;
  let points = 0;
  for (; i < end; i += 1) {
    if (isDigit(bytes[i])) digits += 1;
    else if (bytes[i] === 0x2e) points += 1;
    else return false;
  }
  return digits > 0 && points <= 1;
}

/** A part of a stream to be written another way. */
interface Replacement {
  readonly from: number;
  readonly to: number;
  readonly written: Buffer;
}

/**
 * The operators of a stream. Anything a reader might read another way is refused; an image
 * written into the stream is added to `images`.
 */
function* operators(bytes: Uint8Array, images: Replacement[]): Generator<string> {
  // What closes each array or dictionary that is open, innermost last.
  const open: string[] = [];
  const closes = (bracket: string): void => {
    if (open.pop() !== bracket) throw unsafe();
  };
  let i = 0;
  while (i < bytes.length) {
    const byte = bytes[i] ?? 0;
    const next = bytes[i + 1];
    const char = String.fromCharCode(byte);
    if (isSpace(byte)) i += 1;
    else if (char === '%') i = endOfLine(bytes, i);
    else if (char === '(') i = endOfString(bytes, i);
    else if (char === '/') i = endOfRegular(bytes, i + 1);
    else if (char === '<' && next !== 0x3c) {
      const end = bytes.indexOf(0x3e, i);
      if (end === -1) throw unsafe();
      i = end + 1;
    } else if (char === '<' || char === '[') {
      open.push(char === '<' ? '>>' : ']');
      i += char === '<' ? 2 : 1;
    } else if ((char === '>' && next === 0x3e) || char === ']') {
      const bracket = char === '>' ? '>>' : ']';
      closes(bracket);
      i += bracket.length;
    } else if (isDelimiter(byte)) throw unsafe();
    else {
      const end = endOfRegular(bytes, i);
      const start = i;
      i = end;
      if (isNumber(bytes, start, end)) continue;
      const word = text(bytes, start, end);
      if (LITERALS.has(word)) continue;
      if (open.length === 0 && word === 'BI') {
        const image = readInlineImage(bytes, end);
        images.push({ from: start, to: image.end, written: image.written });
        i = image.end;
        continue;
      }
      if (open.length > 0 || !OPERATORS.has(word)) throw unsafe();
      yield word;
    }
  }
  if (open.length > 0) throw unsafe();
}

function replaced(bytes: Uint8Array, parts: readonly Replacement[]): Buffer {
  const written: Uint8Array[] = [];
  let from = 0;
  for (const part of parts) {
    written.push(bytes.subarray(from, part.from), part.written);
    from = part.to;
  }
  return Buffer.concat([...written, bytes.subarray(from)]);
}

export interface Checked {
  /** The stream written again, when a viewer could have read the old one another way. */
  readonly content?: Buffer;
  /** The operators to add at the end so that nothing is left open; empty when nothing is. */
  readonly closers: string;
}

/** A stream that restores or closes what it never opened is refused. */
export function checkContent(bytes: Uint8Array): Checked {
  const images: Replacement[] = [];
  const open: Opener[] = [];
  const close = (opener: Opener): boolean => {
    const at = open.lastIndexOf(opener);
    if (at !== -1) open.splice(at, 1);
    return at !== -1;
  };
  for (const operator of operators(bytes, images)) {
    if (operator === 'q' || operator === 'BT') open.push(operator);
    else if (operator === 'BMC' || operator === 'BDC') open.push('BMC');
    else if (operator === 'Q' && !close('q')) throw unsafe();
    else if (operator === 'EMC' && !close('BMC')) throw unsafe();
    else if (operator === 'ET') close('BT');
  }
  const closers = open
    .reverse()
    .map((opener) => CLOSER[opener])
    .join(' ');
  return images.length === 0 ? { closers } : { closers, content: replaced(bytes, images) };
}
