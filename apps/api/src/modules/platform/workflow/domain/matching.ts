import type { FlatStep } from './definition.js';
import { eligibleOf } from './rules.js';
import type { StepState, WorkflowState } from './state.js';

/** One open step of a stage as the matching sees it. */
export interface Waiting {
  readonly entry: FlatStep;
  readonly step: StepState;
}

/**
 * Which of these sibling steps could all still be decided without the `excluded` people: one each where
 * the step asks for distinct actors (a maximum matching, earlier steps first), and any eligible
 * person otherwise. Returns the ids of the steps that are covered.
 */
export function coverable(
  state: WorkflowState,
  waiting: readonly Waiting[],
  excluded: readonly string[] = [],
): ReadonlySet<string> {
  const covered = new Set<string>();
  const distinct: { readonly id: string; readonly users: readonly string[] }[] = [];
  for (const { entry, step } of waiting) {
    const users = eligibleOf(state, entry, step.candidates)
      .map((candidate) => candidate.userId)
      .filter((userId) => !entry.step.distinctActors || !excluded.includes(userId));
    if (entry.step.distinctActors) {
      distinct.push({ id: step.id, users: [...new Set(users)] });
    } else if (users.length > 0) {
      covered.add(step.id);
    }
  }
  const takenBy = new Map<string, number>();
  const assign = (index: number, seen: Set<string>): boolean =>
    (distinct[index]?.users ?? []).some((userId) => {
      if (seen.has(userId)) return false;
      seen.add(userId);
      const holder = takenBy.get(userId);
      if (holder !== undefined && !assign(holder, seen)) return false;
      takenBy.set(userId, index);
      return true;
    });
  distinct.forEach((step, index) => {
    if (assign(index, new Set())) covered.add(step.id);
  });
  return covered;
}
