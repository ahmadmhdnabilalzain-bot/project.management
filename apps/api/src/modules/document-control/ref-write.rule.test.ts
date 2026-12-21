import { describe, expect, it } from 'vitest';
import { findRefWrites } from './ref-write.rule.js';

describe('findRefWrites', () => {
  it.each([
    ['an object property', 'const row = { id, ref: "X" };'],
    ['a shorthand property', 'const row = { id, ref };'],
    ['a shorthand at the end', 'tx.insert(drawings).values({ title, ref })'],
    ['a multi-line values call', 'values({\n  title,\n  ref: number.formatted,\n})'],
    ['an assignment', 'row.ref = number.formatted;'],
    ['a set call', 'tx.update(t).set({ ref: next })'],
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
  ])('does_not_flag_%s', (_name, source) => {
    expect(findRefWrites(source)).toEqual([]);
  });

  it('reports_the_line_of_each_write', () => {
    const source = 'const a = 1;\nconst row = { ref: x };\nrow.ref = y;';
    expect(findRefWrites(source).map((write) => write.line)).toEqual([2, 3]);
  });
});
