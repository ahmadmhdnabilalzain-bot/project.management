import { describe, expect, it } from 'vitest';
import { parse } from './parser.js';
import { evaluate } from './evaluate.js';
import { DEFAULT_EXPR_LIMITS, parseExprLimits, type ExprLimits } from './limits.js';

describe('ExprLimits cannot be skipped (#163)', () => {
  const raised = { ...DEFAULT_EXPR_LIMITS, maxDepth: 100_000 };

  it('rejects_a_hand_built_limits_object_at_compile_time', () => {
    // @ts-expect-error: a plain object is not a parsed `ExprLimits`.
    const literal: ExprLimits = { ...raised, maxSteps: 1 };
    expect(literal.maxSteps).toBe(1);
  });

  it('rejects_a_copy_that_raised_a_cap_at_run_time', () => {
    expect(() => parse('1 + 1', raised)).toThrow(/parseExprLimits/);
    expect(() => evaluate(parse('1'), new Map(), { limits: raised })).toThrow(/parseExprLimits/);
  });

  it('accepts_what_parseExprLimits_returns', () => {
    const limits = parseExprLimits({ maxSteps: 50 });
    expect(evaluate(parse('1 + 1', limits), new Map(), { limits })).toBe(2);
  });
});
