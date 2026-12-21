import { EXPR_ERROR_CODES, ExprError } from './errors.js';

export type TokenKind = 'num' | 'str' | 'ident' | 'punct' | 'end';

export interface Token {
  readonly kind: TokenKind;
  /** Identifier name, punctuation text, or the decoded string. Empty for `end`. */
  readonly text: string;
  /** Numeric value for `num` tokens, otherwise 0. */
  readonly value: number;
  readonly pos: number;
}

/** Words that are operators or literals, never field or function names. */
export const KEYWORDS: ReadonlySet<string> = new Set(['and', 'or', 'not', 'in', 'true', 'false']);

const MAX_INTEGER_DIGITS = 15;
const MAX_FRACTION_DIGITS = 6;
const TWO_CHAR_PUNCT: ReadonlySet<string> = new Set(['&&', '||', '==', '!=', '<=', '>=']);
const ONE_CHAR_PUNCT = '()[],.!-+*/%<>';
/** Bidirectional override and isolate controls (design §3.3). LRM, RLM and ALM stay allowed. */
const BIDI_CONTROL = /[‪-‮⁦-⁩]/u;

const isDigit = (c: string): boolean => c >= '0' && c <= '9';
const isIdentStart = (c: string): boolean =>
  (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || c === '_';
const isIdentPart = (c: string): boolean => isIdentStart(c) || isDigit(c);
const isSpace = (c: string): boolean => c === ' ' || c === '\t' || c === '\n' || c === '\r';

/** Turns expression text into tokens. Linear time, never throws anything but `ExprError`. */
export function tokenize(source: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  while (i < source.length) {
    const c = source.charAt(i);
    if (isSpace(c)) {
      i += 1;
    } else if (isDigit(c)) {
      i = readNumber(source, i, tokens);
    } else if (c === "'") {
      i = readString(source, i, tokens);
    } else if (isIdentStart(c)) {
      i = readIdentifier(source, i, tokens);
    } else {
      i = readPunct(source, i, tokens);
    }
  }
  tokens.push({ kind: 'end', text: '', value: 0, pos: source.length });
  return tokens;
}

function readNumber(source: string, start: number, out: Token[]): number {
  let i = start;
  while (isDigit(source.charAt(i))) i += 1;
  const integerDigits = i - start;
  let fractionDigits = 0;
  if (source.charAt(i) === '.' && isDigit(source.charAt(i + 1))) {
    i += 1;
    const fractionStart = i;
    while (isDigit(source.charAt(i))) i += 1;
    fractionDigits = i - fractionStart;
  }
  if (integerDigits > MAX_INTEGER_DIGITS || fractionDigits > MAX_FRACTION_DIGITS) {
    throw new ExprError(EXPR_ERROR_CODES.syntax, 'Number literal has too many digits', {
      position: start,
    });
  }
  // A letter or underscore glued to a number (`1e9`, `2x`) is never valid: there are no exponents.
  if (isIdentPart(source.charAt(i))) {
    throw new ExprError(EXPR_ERROR_CODES.syntax, 'Unexpected character after number', {
      position: i,
    });
  }
  out.push({ kind: 'num', text: '', value: Number(source.slice(start, i)), pos: start });
  return i;
}

function readIdentifier(source: string, start: number, out: Token[]): number {
  let i = start;
  while (isIdentPart(source.charAt(i))) i += 1;
  out.push({ kind: 'ident', text: source.slice(start, i), value: 0, pos: start });
  return i;
}

function readPunct(source: string, start: number, out: Token[]): number {
  const two = source.slice(start, start + 2);
  if (TWO_CHAR_PUNCT.has(two)) {
    out.push({ kind: 'punct', text: two, value: 0, pos: start });
    return start + 2;
  }
  const one = source.charAt(start);
  if (ONE_CHAR_PUNCT.includes(one)) {
    out.push({ kind: 'punct', text: one, value: 0, pos: start });
    return start + 1;
  }
  throw new ExprError(EXPR_ERROR_CODES.syntax, 'Unexpected character', {
    position: start,
    params: { character: describeCharacter(source, start) },
  });
}

/** Strings use single quotes. Escapes: `\'`, `\\` and `\n`. Nothing else may follow a backslash. */
function readString(source: string, start: number, out: Token[]): number {
  let i = start + 1;
  let text = '';
  for (;;) {
    if (i >= source.length) {
      throw new ExprError(EXPR_ERROR_CODES.syntax, 'Unterminated string', { position: start });
    }
    const c = source.charAt(i);
    if (c === "'") break;
    if (c === '\\') {
      text += readEscape(source, i);
      i += 2;
      continue;
    }
    if (c < ' ' || c === '\u007f') {
      throw new ExprError(EXPR_ERROR_CODES.syntax, 'Control character in string', { position: i });
    }
    text += c;
    i += 1;
  }
  assertCleanText(text, start);
  out.push({ kind: 'str', text, value: 0, pos: start });
  return i + 1;
}

function readEscape(source: string, backslash: number): string {
  const next = source.charAt(backslash + 1);
  if (next === "'" || next === '\\') return next;
  if (next === 'n') return '\n';
  throw new ExprError(EXPR_ERROR_CODES.syntax, 'Unknown escape in string', { position: backslash });
}

/** Rejects lone surrogates, bidi controls and text that is not NFC (design §3.3). */
function assertCleanText(text: string, position: number): void {
  if (!text.isWellFormed()) {
    throw new ExprError(EXPR_ERROR_CODES.syntax, 'Lone surrogate in string', { position });
  }
  if (BIDI_CONTROL.test(text)) {
    throw new ExprError(EXPR_ERROR_CODES.syntax, 'Bidirectional control in string', { position });
  }
  if (text.normalize('NFC') !== text) {
    throw new ExprError(EXPR_ERROR_CODES.syntax, 'String is not NFC-normalised', { position });
  }
}

function describeCharacter(source: string, index: number): string {
  const codePoint = source.codePointAt(index) ?? 0;
  return `U+${codePoint.toString(16).toUpperCase().padStart(4, '0')}`;
}
