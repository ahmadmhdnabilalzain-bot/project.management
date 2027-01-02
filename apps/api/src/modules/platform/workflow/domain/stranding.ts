import { coverable, type Waiting } from './matching.js';
import { type Run, decisionsNeeded, entryFor } from './stage.js';
import type { StepState } from './state.js';

/**
 * One person, one step of a group (`distinctActors`): a decision takes its actor out of the other
 * steps. These rules keep that from leaving a stage that can no longer finish (ADR-0014 D2).
 */

const openSiblings = (run: Run, step: StepState): readonly Waiting[] =>
  run.state.steps
    .filter(
      (other) =>
        other.stageIndex === step.stageIndex && other.id !== step.id && other.status === 'open',
    )
    .map((other) => ({ entry: entryFor(run, other.key), step: other }));

/** How many more decisions the stage needs after those recorded. */
const stillNeeded = (run: Run, stageIndex: number): number =>
  decisionsNeeded(run, stageIndex) -
  run.state.steps.filter((step) => step.stageIndex === stageIndex && step.status === 'decided')
    .length;

/**
 * The people one decision takes out of the other steps: who decides, and who they decide for.
 * `violatedRule` bars both, and with the second every other delegate of theirs.
 */
export const takenByDecision = (actorId: string, actingForId: string | null): readonly string[] =>
  actingForId === null ? [actorId] : [actorId, actingForId];

/**
 * Whether these people being taken by a decision on this step would cost the stage a step it still
 * needs. Once a decision is recorded the author can no longer recall, so it is refused before it is
 * made.
 */
export function strandsSibling(run: Run, step: StepState, taken: readonly string[]): boolean {
  if (entryFor(run, step.key).group === null) {
    return false;
  }
  const needed = stillNeeded(run, step.stageIndex) - 1;
  if (needed <= 0) {
    return false;
  }
  const siblings = openSiblings(run, step);
  return (
    coverable(run.state, siblings, taken).size <
    Math.min(needed, coverable(run.state, siblings).size)
  );
}

/**
 * Whether handing this step to other people would leave the stage able to take fewer of the
 * decisions it needs than it can now.
 */
export function reassignmentStrands(run: Run, before: StepState, after: StepState): boolean {
  const entry = entryFor(run, before.key);
  if (entry.group === null) {
    return false;
  }
  const siblings = openSiblings(run, before);
  const needed = stillNeeded(run, before.stageIndex);
  const covered = (step: StepState): number =>
    Math.min(needed, coverable(run.state, [...siblings, { entry, step }]).size);
  return covered(after) < covered(before);
}

/** Whether an unassignable step, once opened for these people, could be decided beside the rest. */
export function addsNothing(run: Run, step: StepState): boolean {
  const entry = entryFor(run, step.key);
  if (entry.group === null) {
    return false;
  }
  const siblings = openSiblings(run, step);
  return (
    coverable(run.state, [...siblings, { entry, step }]).size <= coverable(run.state, siblings).size
  );
}

/** After a decision: the open steps of the stage whose work item these people must no longer hold. */
export function announceNarrowedSiblings(
  run: Run,
  stageIndex: number,
  taken: readonly string[],
): void {
  for (const step of run.state.steps) {
    const isNarrowed =
      step.stageIndex === stageIndex &&
      step.status === 'open' &&
      // A step with a question waiting is the submitter's to answer: their item stays.
      step.awaitingSince === null &&
      entryFor(run, step.key).step.distinctActors;
    if (!isNarrowed) continue;
    for (const userId of taken) {
      if (step.candidates.some((candidate) => candidate.userId === userId)) {
        run.effects.push({ type: 'assignees_changed', stepId: step.id, userId });
      }
    }
  }
}
