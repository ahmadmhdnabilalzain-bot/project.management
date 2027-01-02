import { flattenSteps, isUsableActorRef, type WorkflowDefinition } from './definition.js';
import { WORKFLOW_RULES, WorkflowRuleError, WorkflowUsageError } from './errors.js';
import type { ExtraConstraint } from './state.js';

/**
 * The maker-checker rules a module adds to a template (ADR-0014 D2). They can only tighten, so an
 * instance keeps every one it was ever given: a resubmission adds to them and never replaces them.
 */

interface Problem {
  readonly message: string;
  /** The definition has no such step: the template is short, whatever the module passed. */
  readonly stepMissing: boolean;
}

/** What is wrong with a constraint against a definition, or null when every rule can take effect. */
function problemWith(
  definition: WorkflowDefinition,
  extra: readonly ExtraConstraint[],
): Problem | null {
  const flat = flattenSteps(definition);
  for (const constraint of extra) {
    const constrained = flat.find((entry) => entry.step.key === constraint.stepKey);
    if (constrained === undefined) {
      const message = `extraConstraints names the unknown step "${constraint.stepKey}".`;
      return { message, stepMissing: true };
    }
    const unusable = constraint.actorNot.find((ref) => !isUsableActorRef(ref, constrained, flat));
    if (unusable !== undefined) {
      const message = `extraConstraints has the invalid reference "${unusable}" on step "${constraint.stepKey}".`;
      return { message, stepMissing: false };
    }
  }
  return null;
}

/**
 * Constraints a module passes now. A step the template lacks is the template's fault (a published
 * definition is data) and answers TEMPLATE_INVALID; a reference that cannot take effect is the
 * module's bug.
 */
export function assertExtraConstraints(
  definition: WorkflowDefinition,
  extra: readonly ExtraConstraint[],
): void {
  const problem = problemWith(definition, extra);
  if (problem?.stepMissing === true) {
    throw new WorkflowRuleError(
      WORKFLOW_RULES.templateInvalid,
      `The workflow template lacks a step this record needs. ${problem.message}`,
    );
  }
  if (problem !== null) {
    throw new WorkflowUsageError(problem.message);
  }
}

/**
 * Constraints carried from an earlier cycle. A newer template version that dropped a step they name
 * would silently drop the rule with it, so the resubmission is refused until the template is fixed.
 */
export function assertStillApplies(
  definition: WorkflowDefinition,
  carried: readonly ExtraConstraint[],
): void {
  const problem = problemWith(definition, carried);
  if (problem !== null) {
    throw new WorkflowRuleError(
      WORKFLOW_RULES.templateInvalid,
      `The current template version cannot keep a rule of this workflow. ${problem.message}`,
    );
  }
}

/** The union of both lists, one entry per step, earlier references first. */
export function addConstraints(
  carried: readonly ExtraConstraint[],
  added: readonly ExtraConstraint[],
): ExtraConstraint[] {
  const byStep = new Map<string, Set<string>>();
  for (const { stepKey, actorNot } of [...carried, ...added]) {
    byStep.set(stepKey, new Set([...(byStep.get(stepKey) ?? []), ...actorNot]));
  }
  return [...byStep].map(([stepKey, refs]) => ({ stepKey, actorNot: [...refs] }));
}
