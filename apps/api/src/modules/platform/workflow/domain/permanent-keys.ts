import { flattenSteps, type WorkflowDefinition } from './definition.js';
import type { WorkflowIssue } from './errors.js';

const ACTOR_OF_STEP = /^step:([a-z][A-Za-z0-9]*)\.actor$/;

/**
 * A step key a maker-checker rule of an earlier version names is permanent: instances of the record
 * carry who decided it, and a renamed or dropped key would free them to check their own work.
 */
export function missingPermanentKeys(
  earlier: readonly WorkflowDefinition[],
  next: WorkflowDefinition,
): readonly WorkflowIssue[] {
  const present = new Set(flattenSteps(next).map(({ step }) => step.key));
  const relied = earlier.flatMap((definition) =>
    flattenSteps(definition).flatMap(({ step }) =>
      (step.constraints?.actorNot ?? []).flatMap((ref) => ACTOR_OF_STEP.exec(ref)?.[1] ?? []),
    ),
  );
  return [...new Set(relied)]
    .filter((key) => !present.has(key))
    .map((key) => ({
      path: 'stages',
      message: `The step "${key}" is named by a maker-checker rule of an earlier version and cannot be dropped or renamed.`,
    }));
}
