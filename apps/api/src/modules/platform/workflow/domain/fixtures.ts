import type { StageDefinition, StepDefinition, WorkflowDefinition } from './definition.js';

/** Builders for tests: small, valid pieces that a test then bends. */

export function step(key: string, overrides: Partial<StepDefinition> = {}): StepDefinition {
  return {
    key,
    label: { en: key },
    permission: 'submittal:review',
    outcomes: ['approved', 'approved_with_comments', 'revise_and_resubmit', 'rejected'],
    assigneeRule: { kind: 'role', role: 'reviewer' },
    distinctActors: true,
    signatureRequired: false,
    stepUp: false,
    allowDeemed: false,
    ...overrides,
  };
}

export function serial(...steps: readonly StepDefinition[]): readonly StageDefinition[] {
  return steps.map((value) => ({ step: value }));
}

export function definition(
  stages: readonly StageDefinition[],
  overrides: Partial<WorkflowDefinition> = {},
): WorkflowDefinition {
  return {
    commercialFacts: [],
    financial: false,
    stages: [...stages],
    ...overrides,
  };
}

/** A parallel group of two or more steps with the given join rule. Its key is derived from the first step. */
export function group(
  join: 'all' | 'any' | { readonly nOfM: number },
  ...steps: readonly StepDefinition[]
): StageDefinition {
  const first = steps[0];
  if (first === undefined) {
    throw new Error('A group needs steps.');
  }
  return { group: { key: `g${first.key}`, join, steps: [...steps] } };
}
