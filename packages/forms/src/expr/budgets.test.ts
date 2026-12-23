import { describe, expect, it } from 'vitest';
import {
  createStepMeter,
  DEFAULT_EXPR_LIMITS,
  evaluate,
  ExprError,
  parse,
  parseExprLimits,
  type ExprEnv,
  type ExprErrorCode,
  type Value,
} from './index.js';

const codeOf = (action: () => unknown): ExprErrorCode | 'NO_ERROR' => {
  try {
    action();
    return 'NO_ERROR';
  } catch (error) {
    if (error instanceof ExprError) return error.code;
    throw error;
  }
};

const run = (source: string, env: ExprEnv = new Map(), limits = DEFAULT_EXPR_LIMITS): Value =>
  evaluate(parse(source, limits), env, { limits });

describe('budgets (design §2.5.6): at the limit passes, one past fails with its own code', () => {
  it('expression length 500', () => {
    const atLimit = '1'.padEnd(500, ' ');
    expect(atLimit).toHaveLength(500);
    expect(codeOf(() => parse(atLimit))).toBe('NO_ERROR');
    expect(codeOf(() => parse(`${atLimit} `))).toBe('EXPR_TOO_LONG');
  });

  it('AST nodes 200', () => {
    // A list of n items is n + 1 nodes and only two levels deep.
    const list = (items: number): string =>
      `[${Array.from({ length: items }, () => '1').join(',')}]`;
    expect(parse(list(199)).nodeCount).toBe(200);
    expect(codeOf(() => parse(list(199)))).toBe('NO_ERROR');
    expect(codeOf(() => parse(list(200)))).toBe('EXPR_TOO_COMPLEX');
  });

  it('nesting depth 16, for parentheses, lists and call arguments', () => {
    const parens = (n: number): string => `${'('.repeat(n)}1${')'.repeat(n)}`;
    expect(codeOf(() => parse(parens(15)))).toBe('NO_ERROR');
    expect(codeOf(() => parse(parens(16)))).toBe('EXPR_TOO_DEEP');
    const lists = (n: number): string => `${'['.repeat(n)}1${']'.repeat(n)}`;
    expect(codeOf(() => parse(lists(15)))).toBe('NO_ERROR');
    expect(codeOf(() => parse(lists(16)))).toBe('EXPR_TOO_DEEP');
    const calls = (n: number): string => `${'abs('.repeat(n)}1${')'.repeat(n)}`;
    expect(codeOf(() => parse(calls(7)))).toBe('NO_ERROR');
    expect(codeOf(() => parse(calls(16)))).toBe('EXPR_TOO_DEEP');
  });

  it('tree depth: a long left chain is as deep as a nested one', () => {
    const limits = parseExprLimits({ maxDepth: 5 });
    expect(codeOf(() => parse('1+1+1+1+1', limits))).toBe('NO_ERROR');
    expect(codeOf(() => parse('1+1+1+1+1+1', limits))).toBe('EXPR_TOO_DEEP');
  });

  it('interpreter steps 10,000', () => {
    const limits = parseExprLimits({ maxSteps: 10_000 });
    // sum(xs) costs 1 (call) + 1 (ref) + n (ref list) + n (sum).
    const list = (n: number): ExprEnv => new Map([['xs', Array.from({ length: n }, () => 1)]]);
    expect(codeOf(() => run('sum(xs)', list(499), limits))).toBe('NO_ERROR');
    expect(codeOf(() => run('sum(xs)', list(999), limits))).toBe('NO_ERROR');
    const tight = parseExprLimits({ maxSteps: 2_000 });
    expect(codeOf(() => run('sum(xs)', list(999), tight))).toBe('NO_ERROR');
    expect(codeOf(() => run('sum(xs)', list(1_000), tight))).toBe('EXPR_BUDGET');
  });

  it('a short-circuited branch costs no steps', () => {
    const limits = parseExprLimits({ maxSteps: 3 });
    expect(codeOf(() => run('true || 1 + 2 + 3 + 4', new Map(), limits))).toBe('NO_ERROR');
    expect(codeOf(() => run('false || 1 + 2 + 3 + 4', new Map(), limits))).toBe('EXPR_BUDGET');
  });

  it('list literal and projection length 1,000', () => {
    const projection = (n: number): ExprEnv =>
      new Map([['rows.f', Array.from({ length: n }, () => 1)]]);
    expect(codeOf(() => run('count(rows.f)', projection(1_000)))).toBe('NO_ERROR');
    expect(codeOf(() => run('count(rows.f)', projection(1_001)))).toBe('EXPR_BUDGET');
    const literal = parseExprLimits({ maxListLength: 3, maxNodes: 50 });
    expect(codeOf(() => run('[1, 2, 3]', new Map(), literal))).toBe('NO_ERROR');
    expect(codeOf(() => run('[1, 2, 3, 4]', new Map(), literal))).toBe('EXPR_BUDGET');
  });

  it('produced string length 1,000', () => {
    const env: ExprEnv = new Map([['s', 'x'.repeat(500)]]);
    expect(codeOf(() => run('s + s', env))).toBe('NO_ERROR');
    expect(codeOf(() => run('s + s + 1', env))).toBe('EXPR_TYPE');
    expect(codeOf(() => run('(s + s) + s', env))).toBe('EXPR_BUDGET');
  });

  it.each(["notes != ''", "coalesce(notes, '') != ''", "if(true, notes, '') != ''"])(
    'the cap is on text an expression builds, not on an answer it passes on: %s',
    (source) => {
      expect(run(source, new Map([['notes', 'x'.repeat(1001)]]))).toBe(true);
    },
  );

  it('the pass ceiling is shared by every evaluation of a resolve pass', () => {
    const meter = createStepMeter(10);
    const expr = parse('1 + 1 + 1');
    // 5 nodes per evaluation: two fit, the third crosses the ceiling.
    evaluate(expr, new Map(), { meter });
    evaluate(expr, new Map(), { meter });
    expect(meter.used).toBe(10);
    expect(codeOf(() => evaluate(expr, new Map(), { meter }))).toBe('EXPR_BUDGET');
  });

  it('the default pass ceiling is 1,000,000', () => {
    expect(createStepMeter().limit).toBe(1_000_000);
    expect(DEFAULT_EXPR_LIMITS.maxPassSteps).toBe(1_000_000);
  });

  it('the defaults are the design table', () => {
    expect(DEFAULT_EXPR_LIMITS).toMatchObject({
      maxExpressionLength: 500,
      maxNodes: 200,
      maxDepth: 16,
      maxSteps: 10_000,
      maxListLength: 1_000,
      maxStringLength: 1_000,
    });
  });
});

describe('parseExprLimits caps', () => {
  it('accepts overrides up to the caps and rejects above them at configuration time', () => {
    expect(parseExprLimits({ maxDepth: 64 }).maxDepth).toBe(64);
    expect(() => parseExprLimits({ maxDepth: 65 })).toThrow();
    expect(parseExprLimits({ maxExpressionLength: 10_000 }).maxExpressionLength).toBe(10_000);
    expect(() => parseExprLimits({ maxExpressionLength: 10_001 })).toThrow();
  });

  it('a flat chain of 17 operands is EXPR_TOO_DEEP and the message says what to do', () => {
    const chain = Array.from({ length: 17 }, () => '1').join('+');
    expect(codeOf(() => parse(chain))).toBe('EXPR_TOO_DEEP');
    try {
      parse(chain);
      expect.unreachable();
    } catch (error) {
      expect((error as ExprError).message).toContain('x in [a, b]');
      expect((error as ExprError).params).toMatchObject({
        limit: 16,
        hint: 'flat_chain_use_in_list',
      });
    }
    expect(codeOf(() => parse(Array.from({ length: 16 }, () => '1').join('+')))).toBe('NO_ERROR');
  });
});

describe('parseExprLimits', () => {
  it('fills defaults and freezes the result', () => {
    const limits = parseExprLimits({ maxSteps: 5 });
    expect(limits.maxSteps).toBe(5);
    expect(limits.maxDepth).toBe(16);
    expect(Object.isFrozen(limits)).toBe(true);
  });

  it.each([
    { maxSteps: 0 },
    { maxDepth: -1 },
    { maxNodes: 1.5 },
    { maxExpressionLength: Number.NaN },
  ])('rejects %j at start-up', (bad) => {
    expect(() => parseExprLimits(bad)).toThrow();
  });

  it('rejects an unknown key, so a typo in configuration fails loudly', () => {
    expect(() => parseExprLimits({ maxStep: 5 } as never)).toThrow();
  });
});
