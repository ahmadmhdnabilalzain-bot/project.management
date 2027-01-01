import type { FormDefinition } from '../dsl/definition.js';
import { DEFAULT_FORM_LIMITS } from '../dsl/limits.js';
import { FormDefinitionError } from './errors.js';
import { parseDefinition } from './parse-definition.js';
import { checklistHostRule } from './rule-checklist-host.js';
import { commercialRule } from './rule-commercial.js';
import { expressionRule } from './rule-expressions.js';
import { fieldRule } from './rule-fields.js';
import { keyRule } from './rule-keys.js';
import { lineageRule } from './rule-lineage.js';
import { wiringRule } from './rule-wiring.js';
import type { LintOptions, LintResult, LintRule } from './types.js';

/** Run in this order, so the report is stable. Each rule is independent of the others. */
const RULES: readonly LintRule[] = [
  keyRule,
  lineageRule,
  fieldRule,
  expressionRule,
  wiringRule,
  commercialRule,
  checklistHostRule,
];

/**
 * Publish-time lint (design §2.6). Parses `input` against the DSL schema within the limits,
 * and when it parses runs every rule and reports all problems at once, each with a path and
 * a stable code. Pure: the same input and options give the same issues in the same order.
 */
export function lintDefinition(input: unknown, options: LintOptions): LintResult {
  const parsed = parseDefinition(input, options.limits ?? DEFAULT_FORM_LIMITS);
  if (!parsed.ok) return parsed;
  const { definition, sites } = parsed;
  const issues = RULES.flatMap((rule) => rule({ definition, options, sites }));
  return issues.length === 0 ? { ok: true, definition, issues: [] } : { ok: false, issues };
}

/** The definition when it lints clean, otherwise a `FormDefinitionError`. */
export function assertDefinition(input: unknown, options: LintOptions): FormDefinition {
  const result = lintDefinition(input, options);
  if (!result.ok) throw new FormDefinitionError(result.issues);
  return result.definition;
}
