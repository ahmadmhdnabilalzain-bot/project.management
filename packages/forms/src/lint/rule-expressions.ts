import type { FormDefinition, FormSection } from '../dsl/definition.js';
import {
  checkExpr,
  collectRefs,
  DEFAULT_EXPR_LIMITS,
  describeType,
  ExprError,
  orderByDependencies,
  parse,
  resultFits,
  type ExprLimits,
  type ExprScope,
  type ExprType,
  type ParsedExpr,
} from '../expr/index.js';
import { LINT_CODES } from './codes.js';
import { scopeFor } from './scope.js';
import { issue, type LintIssue, type LintRule } from './types.js';

type Path = readonly (string | number)[];

interface ExpressionSite {
  readonly source: string;
  readonly path: Path;
  readonly scope: ExprScope;
  /** `boolean` for conditions and rules, the declared result type for a computed field. */
  readonly expected: ExprType;
  /**
   * The section or field whose visibility or value this expression decides: a node of the
   * dependency graph. `requiredWhen` and rules decide neither, so they have none.
   */
  readonly node?: string;
  readonly isComputed?: boolean;
}

export interface ExpressionAnalysis {
  readonly issues: readonly LintIssue[];
  /** Every expression that parsed, keyed by `expressionKey(path)`. */
  readonly expressions: ReadonlyMap<string, ParsedExpr>;
  /** Section and field keys, each after everything it depends on. Empty when there is a cycle. */
  readonly order: readonly string[];
}

export const expressionKey = (path: Path): string => path.join('.');

/**
 * Design §2.6 item 4: every expression parses, type-checks within the budgets, names fields
 * and functions that exist and has the right result type, and nothing depends on itself,
 * whether through computed values or through visibility.
 */
export function analyseExpressions(
  definition: FormDefinition,
  limits: ExprLimits,
): ExpressionAnalysis {
  const issues: LintIssue[] = [];
  const expressions = new Map<string, ParsedExpr>();
  const graph = dependencyNodes(definition);
  const nodePaths = new Map<string, Path>();
  const signatures = signatureKeys(definition);

  for (const site of expressionSites(definition)) {
    const parsed = parseSite(site, limits, issues);
    if (parsed === undefined) continue;
    expressions.set(expressionKey(site.path), parsed);
    const signed = collectRefs(parsed).find((ref) => signatures.has(ref.field));
    if (signed !== undefined) issues.push(readsSignature(site.path, signed.field));
    if (site.node === undefined) continue;
    graph.get(site.node)?.push(...collectRefs(parsed).map((ref) => ref.field));
    if (site.isComputed === true || !nodePaths.has(site.node)) nodePaths.set(site.node, site.path);
  }

  const order = orderByDependencies(graph);
  if (order.ok) return { issues, expressions, order: order.order };
  const cycle = order.cycle.join(' -> ');
  const path = order.cycle.map((node) => nodePaths.get(node)).find((found) => found !== undefined);
  issues.push(
    issue(LINT_CODES.computedCycle, path ?? [], `Fields depend on each other: ${cycle}`, { cycle }),
  );
  return { issues, expressions, order: [] };
}

const signatureKeys = (definition: FormDefinition): ReadonlySet<string> =>
  new Set(
    definition.sections
      .flatMap((section) => section.fields)
      .filter((field) => field.type === 'signature')
      .map((field) => field.key),
  );

/** A signature is taken after the draft is locked, so nothing may depend on one (§2.4.5). */
const readsSignature = (path: Path, field: string): LintIssue =>
  issue(LINT_CODES.expressionReadsSignature, path, `An expression reads the signature ${field}`, {
    field,
  });

/** One node per section and field. A field also depends on its section's visibility. */
function dependencyNodes(definition: FormDefinition): Map<string, string[]> {
  const graph = new Map<string, string[]>();
  for (const section of definition.sections) {
    graph.set(section.key, []);
    for (const field of section.fields) graph.set(field.key, [section.key]);
  }
  return graph;
}

export const expressionRule: LintRule = ({ definition, options }) =>
  analyseExpressions(definition, options.exprLimits ?? DEFAULT_EXPR_LIMITS).issues;

function parseSite(
  site: ExpressionSite,
  limits: ExprLimits,
  issues: LintIssue[],
): ParsedExpr | undefined {
  try {
    const parsed = parse(site.source, limits);
    const type = checkExpr(parsed, site.scope);
    if (site.expected === 'boolean' && type !== 'boolean') {
      issues.push(
        issue(
          LINT_CODES.expressionNotBoolean,
          site.path,
          `Expression must be true or false, not ${describeType(type)}`,
          {
            actual: describeType(type),
          },
        ),
      );
    } else if (site.isComputed === true && !resultFits(parsed, type, site.expected)) {
      issues.push(
        issue(
          LINT_CODES.computedTypeMismatch,
          site.path,
          `Computed field declares ${describeType(site.expected)} but its expression is ${describeType(type)}`,
          { declared: describeType(site.expected), actual: describeType(type) },
        ),
      );
    }
    return parsed;
  } catch (error) {
    if (!(error instanceof ExprError)) throw error;
    issues.push(
      issue(LINT_CODES.expressionInvalid, site.path, error.message, {
        exprCode: error.code,
        ...(error.position === undefined ? {} : { position: error.position }),
        ...error.params,
      }),
    );
    return undefined;
  }
}

function expressionSites(definition: FormDefinition): ExpressionSite[] {
  const sites: ExpressionSite[] = [];
  definition.sections.forEach((section, sectionIndex) => {
    const sectionPath: Path = ['sections', sectionIndex];
    const outer = scopeFor(definition.sections, undefined);
    const inner = scopeFor(definition.sections, section);
    if (section.visibleWhen !== undefined) {
      sites.push({
        source: section.visibleWhen,
        path: [...sectionPath, 'visibleWhen'],
        scope: outer,
        expected: 'boolean',
        node: section.key,
      });
    }
    section.rules?.forEach((rule, ruleIndex) => {
      sites.push({
        source: rule.expr,
        path: [...sectionPath, 'rules', ruleIndex, 'expr'],
        scope: inner,
        expected: 'boolean',
      });
    });
    section.fields.forEach((field, fieldIndex) => {
      sites.push(...fieldSites(field, [...sectionPath, 'fields', fieldIndex], inner));
    });
  });
  return sites;
}

function fieldSites(
  field: FormSection['fields'][number],
  path: Path,
  scope: ExprScope,
): ExpressionSite[] {
  const sites: ExpressionSite[] = [];
  if (field.visibleWhen !== undefined) {
    sites.push({
      source: field.visibleWhen,
      path: [...path, 'visibleWhen'],
      scope,
      expected: 'boolean',
      node: field.key,
    });
  }
  if ('requiredWhen' in field && field.requiredWhen !== undefined) {
    sites.push({
      source: field.requiredWhen,
      path: [...path, 'requiredWhen'],
      scope,
      expected: 'boolean',
    });
  }
  if (field.type === 'computed') {
    sites.push({
      source: field.expr,
      path: [...path, 'expr'],
      scope,
      expected: field.result,
      node: field.key,
      isComputed: true,
    });
  }
  return sites;
}
