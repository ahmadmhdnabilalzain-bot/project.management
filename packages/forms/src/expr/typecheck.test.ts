import { describe, expect, it } from 'vitest';
import {
  checkExpr,
  describeType,
  ExprError,
  FUNCTION_NAMES,
  parse,
  type ExprScope,
  type ExprType,
  type ScalarType,
} from './index.js';

const scope: ExprScope = {
  fields: new Map<string, ExprType>([
    ['n', 'number'],
    ['t', 'text'],
    ['b', 'boolean'],
    ['d', 'date'],
    ['picks', { list: 'text' }],
  ]),
  rows: new Map([['lap_tests', new Map<string, ScalarType>([['lap_mm', 'number']])]]),
};

const typeOf = (source: string): string => describeType(checkExpr(parse(source), scope));
const codeOf = (source: string): string => {
  try {
    checkExpr(parse(source), scope);
    return 'NO_ERROR';
  } catch (error) {
    if (error instanceof ExprError) return error.code;
    throw error;
  }
};

describe('static type check (design §2.6 item 4)', () => {
  it.each([
    ['1 + 2', 'number'],
    ["t + 'x'", 'text'],
    ['n > 1 && b', 'boolean'],
    ["t in ['a', 'b']", 'boolean'],
    ['picks', 'list of text'],
    ['lap_tests.lap_mm', 'list of number'],
    ['sum(lap_tests.lap_mm) / count(lap_tests.lap_mm)', 'number'],
    ['avg(lap_tests.lap_mm)', 'number'],
    ["count_where(picks, 'a')", 'number'],
    ["count_where(t, 'a')", 'number'],
    ['if(b, 1, 2)', 'number'],
    ["if(b, d, '2026-01-01')", 'date'],
    ['coalesce(n, 0)', 'number'],
    ["coalesce('2026-01-01', d)", 'date'],
    ['len(t) + len(picks)', 'number'],
    ["contains(t, 'x')", 'boolean'],
    ['is_answered(picks)', 'boolean'],
    ["add_days(d, 5) > '2026-01-01'", 'boolean'],
    ["date_diff_days(d, '2026-01-01')", 'number'],
    ["d == '2026-01-01'", 'boolean'],
    ['[]', 'list of any'],
    ["'a' in []", 'boolean'],
    ['-n', 'number'],
    ['!b', 'boolean'],
    ['round(n, 2)', 'number'],
    ['min(n, 3, 4)', 'number'],
  ])('%s is %s', (source, expected) => {
    expect(typeOf(source)).toBe(expected);
  });

  it.each([
    ['missing', 'EXPR_UNKNOWN_REF'],
    ['lap_tests.nope', 'EXPR_UNKNOWN_REF'],
    ['ghost.lap_mm', 'EXPR_UNKNOWN_REF'],
    ['lap_mm', 'EXPR_UNKNOWN_REF'],
    ['constructor', 'EXPR_UNKNOWN_REF'],
    ['nope(1)', 'EXPR_UNKNOWN_FN'],
    ['abs(1, 2)', 'EXPR_ARITY'],
    ["n + 't'", 'EXPR_TYPE'],
    ['t - 1', 'EXPR_TYPE'],
    ['n && b', 'EXPR_TYPE'],
    ['!n', 'EXPR_TYPE'],
    ['-t', 'EXPR_TYPE'],
    ['n == t', 'EXPR_TYPE'],
    ['b < b', 'EXPR_TYPE'],
    ['picks == picks', 'EXPR_TYPE'],
    ['n in n', 'EXPR_TYPE'],
    ["n in ['a']", 'EXPR_TYPE'],
    ["[1, 'a']", 'EXPR_TYPE'],
    ['[[1]]', 'EXPR_TYPE'],
    ['sum(picks)', 'EXPR_TYPE'],
    ['sum(n)', 'EXPR_TYPE'],
    ['count(n)', 'EXPR_TYPE'],
    ["count_where(n, 'a')", 'EXPR_TYPE'],
    ['count_where(picks, picks)', 'EXPR_TYPE'],
    ['if(n, 1, 2)', 'EXPR_TYPE'],
    ["if(b, 1, 'a')", 'EXPR_TYPE'],
    ['len(n)', 'EXPR_TYPE'],
    ['contains(n, t)', 'EXPR_TYPE'],
    ['date_diff_days(t, d)', 'EXPR_TYPE'],
    ["add_days(d, 'x')", 'EXPR_TYPE'],
    ["coalesce(n, 'a')", 'EXPR_TYPE'],
    ['round(n, 9)', 'EXPR_RANGE'],
    ['round(n, 1.5)', 'EXPR_RANGE'],
    ["'2026-02-30' == d", 'EXPR_TYPE'],
  ])('%s fails with %s', (source, code) => {
    expect(codeOf(source)).toBe(code);
  });

  it('accepts a date-shaped text literal only where a date is wanted', () => {
    expect(codeOf("d == '2026-02-28'")).toBe('NO_ERROR');
    expect(codeOf("t == '2026-02-28'")).toBe('NO_ERROR');
    expect(codeOf("n == '2026-02-28'")).toBe('EXPR_TYPE');
  });

  it('gives every whitelisted function a signature, so the table and the checker cannot drift', () => {
    const calls: Record<string, string> = {
      abs: 'abs(1)',
      min: 'min(1)',
      max: 'max(1)',
      round: 'round(1, 0)',
      sum: 'sum(lap_tests.lap_mm)',
      count: 'count(picks)',
      avg: 'avg(lap_tests.lap_mm)',
      count_where: "count_where(picks, 'a')",
      is_answered: 'is_answered(n)',
      coalesce: 'coalesce(n)',
      if: 'if(b, 1, 2)',
      len: 'len(t)',
      contains: "contains(t, 'x')",
      date_diff_days: 'date_diff_days(d, d)',
      add_days: 'add_days(d, 1)',
    };
    expect(Object.keys(calls).sort()).toEqual([...FUNCTION_NAMES].sort());
    for (const call of Object.values(calls)) expect(codeOf(call)).toBe('NO_ERROR');
  });

  it('reports the position of the offending node', () => {
    try {
      checkExpr(parse('1 + missing'), scope);
      expect.unreachable();
    } catch (error) {
      expect((error as ExprError).position).toBe(4);
      expect((error as ExprError).params).toEqual({ name: 'missing' });
    }
  });
});
