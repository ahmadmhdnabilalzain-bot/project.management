import { flattenSteps, isUsableActorRef, type WorkflowDefinition } from './definition.js';
import { WORKFLOW_RULES, WorkflowRuleError, WorkflowUsageError } from './errors.js';
import type { ExtraConstraint } from './state.js';

/**
 * The maker-checker rules a module adds to a template (ADR-0014 D2). They can only tighten, so an
 * instance keeps every one it was ever given: a resubmission adds to them and never replaces them.
 */

/** What is wrong with a constraint against a definition, or null when every rule can take effect. */
function problemWith(
  definition: WorkflowDefinition,
  extra: readonly ExtraConstraint[],
): string | null {
  const flat = flattenSteps(definition);
  for (const constraint of extra) {
    const constrained = flat.find((entry) => entry.step.key === constraint.stepKey);
    if (constrained === undefined) {
      return `extraConstraints names the unknown step "${constraint.stepKey}".`;
    }
    const unusable = constraint.actorNot.find((ref) => !isUsableActorRef(ref, constrained, flat));
    if (unusable !== undefined) {
      return `extraConstraints has the invalid reference "${unusable}" on step "${constraint.stepKey}".`;
    }
  }
  return null;
}

/** Constraints a module passes now. A name that does not resolve is the module's bug. */
export function assertExtraConstraints(
  definition: WorkflowDefinition,
  extra: readonly ExtraConstraint[],
): void {
  const problem = problemWith(definition, extra);
  if (problem !== null) {
    throw new WorkflowUsageError(problem);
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
      `The current template version cannot keep a rule of this workflow. ${problem}`,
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
