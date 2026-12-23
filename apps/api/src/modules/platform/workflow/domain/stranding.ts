import { eligibleOf } from './rules.js';
import { type Run, decisionsNeeded, entryFor } from './stage.js';
import type { StepState } from './state.js';

/**
 * One person, one step of a group (`distinctActors`): a decision takes its actor out of the other
 * steps. These two rules keep that from leaving a stage that can no longer finish (ADR-0014 D2).
 */

/**
 * How many of the open sibling steps could still be decided without `excluded`: one person each
 * where the step asks for distinct actors (a maximum matching), and any eligible person otherwise.
 */
function coverable(run: Run, siblings: readonly StepState[], excluded: string | null): number {
  let free = 0;
  const distinct: string[][] = [];
  for (const step of siblings) {
    const entry = entryFor(run, step.key);
    const users = eligibleOf(run.state, entry, step.candidates)
      .map((candidate) => candidate.userId)
      .filter((userId) => !entry.step.distinctActors || userId !== excluded);
    if (!entry.step.distinctActors) {
      free += users.length > 0 ? 1 : 0;
    } else {
      distinct.push([...new Set(users)]);
    }
  }
  const takenBy = new Map<string, number>();
  const assign = (index: number, seen: Set<string>): boolean =>
    (distinct[index] ?? []).some((userId) => {
      if (seen.has(userId)) return false;
      seen.add(userId);
      const holder = takenBy.get(userId);
      if (holder !== undefined && !assign(holder, seen)) return false;
      takenBy.set(userId, index);
      return true;
    });
  return free + distinct.filter((_, index) => assign(index, new Set())).length;
}

const openSiblings = (run: Run, step: StepState): readonly StepState[] =>
  run.state.steps.filter(
    (other) =>
      other.stageIndex === step.stageIndex && other.id !== step.id && other.status === 'open',
  );

/**
 * Whether this actor deciding this step would cost the stage a step it still needs. Once a
 * decision is recorded the author can no longer recall, so it is refused before it is made.
 */
export function strandsSibling(run: Run, step: StepState, actorId: string): boolean {
  if (entryFor(run, step.key).group === null) {
    return false;
  }
  const decided = run.state.steps.filter(
    (other) => other.stageIndex === step.stageIndex && other.status === 'decided',
  ).length;
  const stillNeeded = decisionsNeeded(run, step.stageIndex) - decided - 1;
  if (stillNeeded <= 0) {
    return false;
  }
  const siblings = openSiblings(run, step);
  return (
    coverable(run, siblings, actorId) < Math.min(stillNeeded, coverable(run, siblings, null))
  );
}

/** After a decision: the open steps of the stage whose work item its actor must no longer hold. */
export function announceNarrowedSiblings(run: Run, stageIndex: number, actorId: string): void {
  for (const step of run.state.steps) {
    const narrowed =
      step.stageIndex === stageIndex &&
      step.status === 'open' &&
      entryFor(run, step.key).step.distinctActors &&
      step.candidates.some((candidate) => candidate.userId === actorId);
    if (narrowed) {
      run.effects.push({ type: 'assignees_changed', stepId: step.id });
    }
  }
}
