/**
 * Static rule of slice DC-0 (design 02 §2.2): a record's `ref` is written only from the return
 * value of `NumberingService.allocateNumber`, so nothing else may write one. Document control
 * code outside the numbering file must not set a `ref` property in an object literal, a Drizzle
 * `values`/`set` argument or an assignment. The check reads source text, so it needs no table.
 * Slice DC-1 tightens it to the real table and column names once they exist.
 */

/** A `ref` key: `ref: x`, shorthand `ref,` or `ref }`, or the quoted `'ref': x`. */
const REF_KEY = /(^|[{,]\s*|\s)#?ref\s*(:|,|\})/;
/** `x.ref = y` or `x['ref'] = y`, with a plain or a compound (`??=`, `||=`, `+=`) assignment. */
const REF_ASSIGNMENT = /(\.ref|\[\s*#ref\s*\])\s*(\?\?|\|\||&&|\+)?=(?!=)/;

export interface RefWrite {
  readonly line: number;
  readonly text: string;
}

/**
 * Comments and string literals, matched in one left-to-right pass, so that `//` or `/*` inside a
 * string does not start a comment and a quote inside a comment does not start a string.
 */
const COMMENT_OR_STRING =
  /\/\*[\s\S]*?\*\/|\/\/[^\n]*|'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"|`(?:[^`\\]|\\.)*`/g;

const blank = (text: string): string => text.replace(/[^\n]/g, ' ');

/** True when the literal at `start` is a property name (`{ 'ref':`) or an element key (`['ref']`). */
function isPropertyName(source: string, start: number, end: number): boolean {
  const before = source.slice(0, start).trimEnd().slice(-1);
  const after = source.slice(end).trimStart().charAt(0);
  if (before === '[') return after === ']';
  return (before === '{' || before === ',') && after === ':';
}

/**
 * Removes comments and string contents, so prose that mentions `ref:` is not a write. A quoted
 * `ref` that names a property is kept as `#ref`, which no identifier can spell.
 */
function stripCommentsAndStrings(source: string): string {
  return source.replace(COMMENT_OR_STRING, (literal: string, offset: number) => {
    const namesRef = literal.slice(1, -1) === 'ref' && !literal.startsWith('/');
    return namesRef && isPropertyName(source, offset, offset + literal.length)
      ? '#ref'
      : blank(literal);
  });
}

/** The lines of `source` that write a `ref`. */
export function findRefWrites(source: string): RefWrite[] {
  const lines = stripCommentsAndStrings(source).split('\n');
  const original = source.split('\n');
  const found: RefWrite[] = [];
  lines.forEach((line, index) => {
    if (REF_KEY.test(line) || REF_ASSIGNMENT.test(line)) {
      found.push({ line: index + 1, text: (original[index] ?? '').trim() });
    }
  });
  return found;
}
