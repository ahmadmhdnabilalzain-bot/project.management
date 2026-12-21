import { describe, expect, it } from 'vitest';
import { collectRefs, orderByDependencies, parse } from './index.js';

describe('collectRefs', () => {
  it('lists each field once in source order, projections included', () => {
    const refs = collectRefs(parse('a + sum(rows.x) + a + if(b, c, rows.x)'));
    expect(refs).toEqual([
      { rows: undefined, field: 'a' },
      { rows: 'rows', field: 'x' },
      { rows: undefined, field: 'b' },
      { rows: undefined, field: 'c' },
    ]);
  });

  it('finds nothing in a constant expression', () => {
    expect(collectRefs(parse("1 + len('x')"))).toEqual([]);
  });
});

describe('orderByDependencies (design §2.5.5)', () => {
  const graph = (entries: Record<string, string[]>): ReadonlyMap<string, readonly string[]> =>
    new Map(Object.entries(entries));

  it('orders a node after what it depends on', () => {
    const result = orderByDependencies(
      graph({ total: ['sub', 'tax'], sub: ['raw'], tax: ['sub'] }),
    );
    expect(result).toEqual({ ok: true, order: ['sub', 'tax', 'total'] });
  });

  it('ignores dependencies that are plain inputs', () => {
    expect(orderByDependencies(graph({ a: ['input_1', 'input_2'] }))).toEqual({
      ok: true,
      order: ['a'],
    });
  });

  it('keeps insertion order for independent nodes, so the result is deterministic', () => {
    expect(orderByDependencies(graph({ z: [], a: [], m: [] }))).toEqual({
      ok: true,
      order: ['z', 'a', 'm'],
    });
  });

  it('accepts an empty graph', () => {
    expect(orderByDependencies(graph({}))).toEqual({ ok: true, order: [] });
  });

  it('reports a self-dependency as a cycle', () => {
    expect(orderByDependencies(graph({ a: ['a'] }))).toEqual({ ok: false, cycle: ['a', 'a'] });
  });

  it('reports a two-node cycle as a closed path', () => {
    expect(orderByDependencies(graph({ a: ['b'], b: ['a'] }))).toEqual({
      ok: false,
      cycle: ['a', 'b', 'a'],
    });
  });

  it('reports a cycle behind an acyclic prefix', () => {
    const result = orderByDependencies(graph({ ok: [], a: ['ok', 'b'], b: ['c'], c: ['a'] }));
    expect(result).toEqual({ ok: false, cycle: ['a', 'b', 'c', 'a'] });
  });
});
