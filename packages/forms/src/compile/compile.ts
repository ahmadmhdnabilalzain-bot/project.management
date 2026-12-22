import type { FormDefinition, FormField, FormSection } from '../dsl/definition.js';
import { DEFAULT_FORM_LIMITS, type FormLimits } from '../dsl/limits.js';
import { DEFAULT_EXPR_LIMITS, type ExprLimits, type ParsedExpr } from '../expr/index.js';
import { FormDefinitionError } from '../lint/errors.js';
import { parseDefinition } from '../lint/parse-definition.js';
import { analyseExpressions } from '../lint/rule-expressions.js';
import { keyRule } from '../lint/rule-keys.js';
import type { LintCatalogue } from '../lint/types.js';
import { buildLeaves, type Leaf } from '../answers/leaves.js';

export interface CompileOptions {
  readonly limits?: FormLimits;
  readonly exprLimits?: ExprLimits;
}

/** A dependency-graph node: what `order` names. */
export type CompiledNode =
  | { readonly kind: 'section'; readonly section: FormSection; readonly sectionIndex: number }
  | {
      readonly kind: 'field';
      readonly field: FormField;
      readonly section: FormSection;
      readonly path: readonly (string | number)[];
    };

/** A definition that is ready to check answers against. Shared by the cache: do not change it. */
export interface CompiledForm {
  readonly definition: FormDefinition;
  readonly limits: FormLimits;
  readonly exprLimits: ExprLimits;
  readonly expressions: ReadonlyMap<string, ParsedExpr>;
  /** Section and field keys, each after everything its visibility or value depends on. */
  readonly order: readonly string[];
  readonly nodes: ReadonlyMap<string, CompiledNode>;
  /** The answer schema of each field that takes an answer. */
  readonly leaves: ReadonlyMap<string, Leaf>;
}

/** Keys are checked without a catalogue: a published version must keep compiling when it changes. */
const NO_CATALOGUE: LintCatalogue = {
  units: new Set(),
  moneyUnits: new Set(),
  permissions: new Set(),
  workflowTemplateKeys: new Set(),
  hostTypes: new Set(),
  partyTypes: new Set(),
};

/**
 * Parses a definition at the edge and compiles it (design §3.2). It does not repeat the
 * publish lint: only what evaluating answers needs (schema, unique keys, expressions).
 * Throws `FormDefinitionError` with a path and a code per problem.
 */
export function compileForm(input: unknown, options: CompileOptions = {}): CompiledForm {
  const limits = options.limits ?? DEFAULT_FORM_LIMITS;
  const exprLimits = options.exprLimits ?? DEFAULT_EXPR_LIMITS;
  const parsed = parseDefinition(input, limits);
  if (!parsed.ok) throw new FormDefinitionError(parsed.issues);
  const { definition, sites } = parsed;

  const analysis = analyseExpressions(definition, exprLimits);
  const lintOptions = { catalogue: NO_CATALOGUE, computedFieldsEnabled: true };
  const issues = [...keyRule({ definition, sites, options: lintOptions }), ...analysis.issues];
  if (issues.length > 0) throw new FormDefinitionError(issues);

  const nodes = new Map<string, CompiledNode>();
  definition.sections.forEach((section, sectionIndex) => {
    nodes.set(section.key, { kind: 'section', section, sectionIndex });
  });
  for (const { field, section, path } of sites) {
    nodes.set(field.key, { kind: 'field', field, section, path });
  }
  return Object.freeze({
    definition,
    limits,
    exprLimits,
    expressions: analysis.expressions,
    order: analysis.order,
    nodes,
    leaves: buildLeaves(definition, limits),
  });
}
