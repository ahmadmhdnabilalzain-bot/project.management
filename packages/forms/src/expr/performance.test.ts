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
 * Design §2.5.7: a resolve pass over 499 conditional expressions took 0.21 ms in the proof of
 * concept; the 5 ms p95 budget is for a mid-range phone and is measured in the R2 spike. A
 * wall-clock gate of 5 ms is not reliable on a shared CI runner under coverage (it measured
 * 20 ms p95 there), so the regression guard is the deterministic step count, with a loose
 * timing ceiling that only catches an order-of-magnitude slowdown.
 */
const FIELDS = 500;
const CEILING_MS = 100;
/** Steps one pass costs today, to within 10%. A change to the evaluator's cost moves it. */
const EXPECTED_PASS_STEPS = 29_141;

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
  it('a pass costs the expected number of steps, so an evaluator cost change is visible', () => {
    const { expressions, env } = buildForm();
    const meter = createStepMeter();
    for (const expression of expressions) evaluateCondition(expression, env, { meter });
    expect(meter.used).toBeGreaterThan(EXPECTED_PASS_STEPS * 0.9);
    expect(meter.used).toBeLessThan(EXPECTED_PASS_STEPS * 1.1);
    expect(meter.used).toBeLessThan(meter.limit);
  });

  it('a pass over 499 conditional expressions stays far under the timing ceiling (median)', () => {
    const { expressions, env } = buildForm();
    const samples: number[] = [];
    for (let pass = 0; pass < 50; pass += 1) {
      const started = performance.now();
      const meter = createStepMeter();
      for (const expression of expressions) evaluateCondition(expression, env, { meter });
      samples.push(performance.now() - started);
    }
    samples.sort((a, b) => a - b);
    expect(samples[Math.floor(samples.length / 2)] ?? Number.POSITIVE_INFINITY).toBeLessThan(
      CEILING_MS,
    );
  });
});
