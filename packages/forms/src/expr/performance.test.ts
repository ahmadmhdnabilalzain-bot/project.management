import { describe, expect, it } from 'vitest';
import {
  createStepMeter,
  evaluateCondition,
  parse,
  type ExprEnv,
  type ParsedExpr,
  type Value,
} from './index.js';

/**
 * Design §2.5.7: a resolve pass over 499 conditional expressions took 0.21 ms in the
 * proof of concept, and the budget to hold is 5 ms p95 for a 500-field form on a mid-range
 * phone. This test fails when the pass in Node here crosses that budget, which is about
 * 20 times the measured cost, so a real regression trips it and CI noise does not.
 */
const FIELDS = 500;
const BUDGET_MS = 5;

function buildForm(): { readonly expressions: ParsedExpr[]; readonly env: ExprEnv } {
  const env = new Map<string, Value>();
  for (let index = 0; index < FIELDS; index += 1) {
    env.set(`n${String(index)}`, index);
    env.set(`t${String(index)}`, index % 2 === 0 ? 'yes' : 'no');
  }
  env.set(
    'rows.lap',
    Array.from({ length: 50 }, (_, index) => index),
  );
  const expressions = Array.from({ length: FIELDS - 1 }, (_, index) =>
    parse(
      `t${String(index)} == 'yes' && n${String(index)} >= ${String(index % 7)} || sum(rows.lap) > ${String(index)}`,
    ),
  );
  return { expressions, env };
}

describe('performance budget (design §2.5.7)', () => {
  it('resolves 499 conditional expressions under the 5 ms p95 budget', () => {
    const { expressions, env } = buildForm();
    const samples: number[] = [];
    for (let pass = 0; pass < 200; pass += 1) {
      const started = performance.now();
      const meter = createStepMeter();
      for (const expression of expressions) evaluateCondition(expression, env, { meter });
      samples.push(performance.now() - started);
    }
    samples.sort((a, b) => a - b);
    const p95 = samples[Math.floor(samples.length * 0.95)] ?? Number.POSITIVE_INFINITY;
    expect(p95).toBeLessThan(BUDGET_MS);
  });

  it('a whole pass stays well inside the 1,000,000-step ceiling', () => {
    const { expressions, env } = buildForm();
    const meter = createStepMeter();
    for (const expression of expressions) evaluateCondition(expression, env, { meter });
    expect(meter.used).toBeLessThan(meter.limit);
  });
});
