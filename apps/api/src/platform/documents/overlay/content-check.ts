/**
 * Whether a content stream can reach past itself. A viewer keeps a graphics state and marked
 * content that a stream leaves open, or lets it restore what it never saved: either can move or
 * hide what is drawn afterwards, a stamp included.
 */
import { OverlayError } from './errors.js';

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
const SPACE = new Set([0, 9, 10, 12, 13, 32]);
const DELIMITERS = new Set<number>(Buffer.from('()<>[]{}/%', 'latin1'));
const isRegular = (byte: number) => !SPACE.has(byte) && !DELIMITERS.has(byte);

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

const unsafe = () => new OverlayError('SOURCE_UNSAFE_CONTENT');

/** The position after the string that opens at `from`. */
function endOfString(bytes: Uint8Array, from: number): number {
  let depth = 0;
  for (let i = from; i < bytes.length; i += 1) {
    const byte = bytes[i];
    if (byte === 0x5c) i += 1;
    else if (byte === 0x28) depth += 1;
    else if (byte === 0x29 && (depth -= 1) === 0) return i + 1;
  }
  throw unsafe();
}

function endOfRegular(bytes: Uint8Array, from: number): number {
  let end = from;
  while (end < bytes.length && isRegular(bytes[end] ?? 0)) end += 1;
  return end;
}

function endOfLine(bytes: Uint8Array, from: number): number {
  let end = from;
  while (end < bytes.length && bytes[end] !== 10 && bytes[end] !== 13) end += 1;
  return end;
}

/** The operators of a stream. Anything a reader might read another way is refused. */
function* operators(bytes: Uint8Array): Generator<string> {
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
    if (SPACE.has(byte)) i += 1;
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
    } else if (DELIMITERS.has(byte)) throw unsafe();
    else {
      const end = endOfRegular(bytes, i);
      const start = i;
      i = end;
      if (isNumber(bytes, start, end)) continue;
      const word = Buffer.from(bytes.buffer, bytes.byteOffset + start, end - start).toString(
        'latin1',
      );
      if (LITERALS.has(word)) continue;
      if (open.length > 0 || !OPERATORS.has(word)) throw unsafe();
      yield word;
    }
  }
  if (open.length > 0) throw unsafe();
}

/**
 * The operators to add at the end so that the stream leaves nothing open; empty when it already
 * does. A stream that restores or closes what it never opened is refused.
 */
export function closersFor(content: Uint8Array): string {
  const open: Opener[] = [];
  const close = (opener: Opener): boolean => {
    const at = open.lastIndexOf(opener);
    if (at !== -1) open.splice(at, 1);
    return at !== -1;
  };
  for (const operator of operators(content)) {
    if (operator === 'q' || operator === 'BT') open.push(operator);
    else if (operator === 'BMC' || operator === 'BDC') open.push('BMC');
    else if (operator === 'Q' && !close('q')) throw unsafe();
    else if (operator === 'EMC' && !close('BMC')) throw unsafe();
    else if (operator === 'ET') close('BT');
  }
  return open
    .reverse()
    .map((opener) => CLOSER[opener])
    .join(' ');
}
