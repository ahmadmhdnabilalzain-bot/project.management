import { describe, expect, it } from 'vitest';
import {
  type Condition,
  type ConditionContext,
  conditionSchema,
  evaluateCondition,
  measureCondition,
  parsePath,
  pathProblem,
} from './conditions.js';
import { WorkflowRuleError } from './errors.js';

const context: ConditionContext = {
  facts: { kind: 'shop_drawing', 'chain.pmc': true, discipline: 'mep', rounds: 2 },
  commercial: { amountMinor: 5_000_000 },
  threshold: { consultantAuthorityMinor: 2_000_000 },
  steps: { review: { outcome: 'approved_with_comments', decided: true } },
};

const evaluate = (condition: Condition): boolean => evaluateCondition(condition, context);

describe('evaluateCondition', () => {
  it('compares a fact with a literal', () => {
    expect(evaluate({ eq: ['facts.kind', 'shop_drawing'] })).toBe(true);
    expect(evaluate({ ne: ['facts.kind', 'shop_drawing'] })).toBe(false);
  });

  it('reads a dotted fact key', () => {
    expect(evaluate({ eq: ['facts.chain.pmc', true] })).toBe(true);
  });

  it('orders numbers', () => {
    expect(evaluate({ gt: ['facts.rounds', 1] })).toBe(true);
    expect(evaluate({ gte: ['facts.rounds', 2] })).toBe(true);
    expect(evaluate({ lt: ['facts.rounds', 2] })).toBe(false);
    expect(evaluate({ lte: ['facts.rounds', 2] })).toBe(true);
  });

  it('compares a commercial fact with a threshold path', () => {
    expect(evaluate({ gt: ['commercial.amountMinor', 'threshold.consultantAuthorityMinor'] })).toBe(
      true,
    );
  });

  it('tests membership in a literal list', () => {
    expect(evaluate({ in: ['facts.kind', ['drawing', 'shop_drawing']] })).toBe(true);
    expect(evaluate({ in: ['facts.kind', ['drawing']] })).toBe(false);
  });

  it('reads earlier step outcomes of the cycle', () => {
    expect(evaluate({ eq: ['steps.review.outcome', 'approved_with_comments'] })).toBe(true);
    expect(evaluate({ eq: ['steps.review.decided', true] })).toBe(true);
  });

  it('combines with and, or and not', () => {
    expect(
      evaluate({
        and: [{ eq: ['facts.discipline', 'mep'] }, { not: { eq: ['facts.kind', 'x'] } }],
      }),
    ).toBe(true);
    expect(
      evaluate({ or: [{ eq: ['facts.discipline', 'civil'] }, { eq: ['facts.kind', 'x'] }] }),
    ).toBe(false);
  });

  it('fails closed when a fact is missing, so an approval step is never skipped silently', () => {
    expect(() => evaluate({ eq: ['facts.unknown', 'x'] })).toThrow(WorkflowRuleError);
    try {
      evaluate({ eq: ['facts.unknown', 'x'] });
    } catch (error) {
      expect((error as WorkflowRuleError).code).toBe('FACT_MISSING');
      expect((error as WorkflowRuleError).status).toBe(422);
    }
  });

  it('refuses an ordering comparison on non-numbers', () => {
    expect(() => evaluate({ gt: ['facts.kind', 1] })).toThrow(WorkflowRuleError);
  });
});

describe('paths', () => {
  it('accepts every root with camelCase segments', () => {
    expect(pathProblem('facts.discipline')).toBeNull();
    expect(pathProblem('commercial.amountMinor')).toBeNull();
    expect(pathProblem('threshold.consultantAuthorityMinor')).toBeNull();
    expect(pathProblem('steps.review.outcome')).toBeNull();
    expect(pathProblem('steps.review.decided')).toBeNull();
  });

  it.each([
    ['facts', 'needs a root and at least one segment'],
    ['nothing.x', 'needs a root'],
    ['facts.a.b.c.d', 'more than 4 segments'],
    ['facts.Bad-Name', 'camelCase'],
    ['steps.review', 'steps path is steps'],
    ['steps.review.reviewer', 'steps path is steps'],
    [`facts.${'a'.repeat(80)}`, 'longer than 80'],
  ])('rejects %s', (path, fragment) => {
    expect(pathProblem(path)).toContain(fragment);
  });

  it('parses a valid path into root and segments', () => {
    expect(parsePath('facts.chain.pmc')).toEqual({ root: 'facts', segments: ['chain', 'pmc'] });
  });

  it('throws TEMPLATE_INVALID for an invalid path', () => {
    expect(() => parsePath('facts')).toThrow(WorkflowRuleError);
  });
});

describe('conditionSchema and measure', () => {
  it('parses a nested condition', () => {
    const parsed = conditionSchema.safeParse({
      or: [{ eq: ['facts.a', 1] }, { not: { in: ['facts.b', ['x']] } }],
    });
    expect(parsed.success).toBe(true);
  });

  it('rejects an unknown operator and an empty in list', () => {
    expect(conditionSchema.safeParse({ like: ['facts.a', 'x'] }).success).toBe(false);
    expect(conditionSchema.safeParse({ in: ['facts.a', []] }).success).toBe(false);
  });

  it('rejects an in list over 20 literals', () => {
    const list = Array.from({ length: 21 }, (_, index) => `v${String(index)}`);
    expect(conditionSchema.safeParse({ in: ['facts.a', list] }).success).toBe(false);
  });

  it('measures depth and node count', () => {
    const condition: Condition = {
      and: [{ eq: ['facts.a', 1] }, { not: { or: [{ eq: ['facts.b', 2] }] } }],
    };
    expect(measureCondition(condition)).toEqual({ depth: 4, nodes: 5 });
  });
});
