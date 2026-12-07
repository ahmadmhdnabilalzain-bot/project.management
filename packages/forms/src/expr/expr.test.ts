import { describe, expect, it } from 'vitest';
import { evaluate, ExprError, parse, parseExprLimits, type ExprEnv, type Value } from './index.js';

const run = (
  source: string,
  fields: Record<string, Value> = {},
  limits = parseExprLimits(),
): Value => evaluate(parse(source, limits), new Map(Object.entries(fields)), { limits });

const codeOf = (action: () => unknown): string => {
  try {
    action();
  } catch (error) {
    if (error instanceof ExprError) return error.code;
    throw error;
  }
  return 'NO_ERROR';
};

describe('expression engine proof of concept (design §2.5.7)', () => {
  it('evaluates arithmetic with the documented precedence', () => {
    expect(run('1 + 2 * 3 - 4 / 2')).toBe(5);
    expect(run('(1 + 2) * 3 % 4')).toBe(1);
    expect(run('-2 * -3')).toBe(6);
    expect(run("'a' + 'b'")).toBe('ab');
  });

  it('evaluates comparisons, logic and word operators', () => {
    expect(run("cover_ok == 'yes' and bar_dia_mm >= 12", { cover_ok: 'yes', bar_dia_mm: 12 })).toBe(
      true,
    );
    expect(run('not (1 < 2) or 2 in [1, 2]')).toBe(true);
    expect(run('1 < 2 && 3 != 3')).toBe(false);
  });

  it('propagates null: arithmetic gives null, comparisons are false, logic treats it as false', () => {
    const env = { a: null, b: 4 };
    expect(run('a + b', env)).toBeNull();
    expect(run('a < b', env)).toBe(false);
    expect(run('a != b', env)).toBe(false);
    expect(run('!a', env)).toBe(true);
    expect(run('a || b > 3', env)).toBe(true);
  });

  it('fails closed on division by zero and rounds half away from zero on the double', () => {
    expect(run('1 / 0')).toBeNull();
    expect(run('5 % 0')).toBeNull();
    expect(run('round(2.5, 0)')).toBe(3);
    expect(run('round(-2.5, 0)')).toBe(-3);
    expect(run('round(1.005, 2)')).toBe(1);
  });

  it('sums projections, skipping unanswered rows, and evaluates only the chosen if branch', () => {
    expect(run('sum(lap_tests.lap_mm)', { 'lap_tests.lap_mm': [100, null, 250] })).toBe(350);
    expect(run('if(true, 1, 1 / 0 + unknown_field)')).toBe(1);
  });

  it('enforces the length, node and depth budgets with their own codes', () => {
    expect(codeOf(() => parse('1'.repeat(501)))).toBe('EXPR_TOO_LONG');
    expect(codeOf(() => parse(Array.from({ length: 201 }, () => '1').join('+')))).toBe(
      'EXPR_TOO_COMPLEX',
    );
    expect(
      codeOf(() =>
        parse(
          `${'('.repeat(5000)}1${')'.repeat(5000)}`,
          parseExprLimits({ maxExpressionLength: 20_000 }),
        ),
      ),
    ).toBe('EXPR_TOO_DEEP');
    expect(
      codeOf(() => parse('-'.repeat(5000) + '1', parseExprLimits({ maxExpressionLength: 20_000 }))),
    ).toBe('EXPR_TOO_DEEP');
  });

  it('stops runaway evaluation at the step budget', () => {
    const limits = parseExprLimits({ maxSteps: 50 });
    const env: ExprEnv = new Map([['xs', Array.from({ length: 100 }, () => 1)]]);
    expect(codeOf(() => evaluate(parse('sum(xs)', limits), env, { limits }))).toBe('EXPR_BUDGET');
  });

  it('never resolves host names: constructor, __proto__ and toString are unknown', () => {
    for (const hostile of [
      'constructor',
      '__proto__',
      'toString',
      'hasOwnProperty',
      'this',
      'globalThis',
      'process',
    ]) {
      expect(codeOf(() => run(hostile))).toBe('EXPR_UNKNOWN_REF');
    }
    for (const hostile of [
      'constructor()',
      'toString()',
      '__proto__(1)',
      'require(1)',
      "import('fs')",
    ]) {
      expect(codeOf(() => run(hostile))).toBe('EXPR_UNKNOWN_FN');
    }
  });

  it('rejects syntax that could reach code: members, indexing, calls on values, templates, assignment', () => {
    const hostile = [
      "a.constructor.constructor('return process')()",
      "constructor.constructor('return process')()",
      "a['b']",
      '`${1}`',
      'a = 1',
      'a++',
      '(x) => x',
      '2 ** 99',
      '1e999',
    ];
    for (const source of hostile) expect(codeOf(() => parse(source))).toBe('EXPR_SYNTAX');
  });
});
