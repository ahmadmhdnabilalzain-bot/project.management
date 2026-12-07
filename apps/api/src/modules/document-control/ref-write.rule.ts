/**
 * Static rule of slice DC-0 (design 02 §2.2): a record's `ref` is written only from the return
 * value of `NumberingService.allocateNumber`, so nothing else may write one. Document control
 * code outside the numbering file must not set a `ref` property in an object literal, a Drizzle
 * `values`/`set` argument or an assignment. The check reads source text, so it needs no table.
 * Slice DC-1 tightens it to the real table and column names once they exist.
 */

/** A `ref` key (`ref: x`, shorthand `ref,` or `ref }`) or an assignment (`x.ref = y`). */
const REF_KEY = /(^|[{,]\s*|\s)ref\s*(:|,|\})/;
const REF_ASSIGNMENT = /\.ref\s*=(?!=)/;

export interface RefWrite {
  readonly line: number;
  readonly text: string;
}

/** Removes comments and string contents, so prose that mentions `ref:` is not a write. */
function stripCommentsAndStrings(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, (block) => block.replace(/[^\n]/g, ' '))
    .replace(/\/\/.*$/gm, '')
    .replace(/'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"|`(?:[^`\\]|\\.)*`/g, (quoted) =>
      quoted.replace(/[^\n]/g, ' '),
    );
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
