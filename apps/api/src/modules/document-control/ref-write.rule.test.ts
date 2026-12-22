import { describe, expect, it } from 'vitest';
import { findRefWrites } from '../../../test/support/ref-write.rule.js';

describe('findRefWrites', () => {
  it.each([
    ['an object property', 'const row = { id, ref: "X" };'],
    ['a shorthand property', 'const row = { id, ref };'],
    ['a shorthand at the end', 'tx.insert(drawings).values({ title, ref })'],
    ['a multi-line values call', 'values({\n  title,\n  ref: number.formatted,\n})'],
    ['an assignment', 'row.ref = number.formatted;'],
    ['a set call', 'tx.update(t).set({ ref: next })'],
    ['a quoted key', "const row = { 'ref': next };"],
    ['a double-quoted key', 'const row = { id, "ref": next };'],
    ['a bracket assignment', "row['ref'] = next;"],
    ['a logical assignment', 'row.ref ??= next;'],
    ['a write after a URL in a string', "const u = 'https://x.test'; row.ref = next;"],
    ['a write after a string that opens a comment', "const g = 'src/*'; row.ref = next; /* end */"],
    ['a quoted key after a block comment', "const row = { /* c */ 'ref': next };"],
    ['a quoted key after a line comment', "const row = {\n  // c\n  'ref': next,\n};"],
    ['a computed string key', "const row = { ['ref']: next };"],
    ['a computed template key', 'const row = { [`ref`]: next };'],
    ['an escaped key', 'const row = { "\\u0072ef": next };'],
    ['an assignment split over lines', 'row.ref\n  = next;'],
    ['a parenthesised target', '(row.ref) = next;'],
    ['a cast target', '(row.ref as string) = next;'],
    ['a destructuring into the property', '[row.ref] = values;'],
    ['an object destructuring into the property', '({ a: row.ref } = source);'],
    ['a destructuring default', '[row.ref = fallback] = values;'],
    ['a loop target', 'for (row.ref of values) use();'],
    ['a class field', "class Row { ref = 'X'; }"],
    ['a getter', 'const row = { get ref() { return next; } };'],
    ['an increment', 'row.ref++;'],
    ['a cast computed key', "const row = { ['ref' as const]: next };"],
    ['a parenthesised bracket key', "row[('ref')] = next;"],
    ['a parameter property', 'class Row { constructor(public ref: string) {} }'],
  ])('flags_%s', (_name, source) => {
    expect(findRefWrites(source).length).toBeGreaterThan(0);
  });

  it.each([
    ['a comparison', 'if (row.ref === other) return;'],
    ['a read', 'const value = row.ref;'],
    ['a line comment', '// ref: written only by the numbering file'],
    ['a block comment', '/* the ref: column */\nconst a = 1;'],
    ['a string', "const text = 'ref: nope';"],
    ['a longer name', 'const row = { prefix: 1, refresh: 2, referenceId: 3 };'],
    ['a bracket comparison', "if (row['ref'] === other) return;"],
    ['a quoted word in an argument', "compare('ref', other);"],
    ['a write inside a comment after a string', "const a = 'x'; // row.ref = y"],
    ['a plain constructor parameter', 'class Row { constructor(ref: string) {} }'],
    ['a type', 'interface Row { ref: string }\ntype Other = { ref?: string };'],
    ['a destructuring read', 'const { ref } = row;\nfunction f({ ref: x }: Row) {}'],
  ])('does_not_flag_%s', (_name, source) => {
    expect(findRefWrites(source)).toEqual([]);
  });

  it('reports_the_line_of_each_write', () => {
    const source = 'const a = 1;\nconst row = { ref: x };\nrow.ref = y;';
    expect(findRefWrites(source).map((write) => write.line)).toEqual([2, 3]);
  });
});
