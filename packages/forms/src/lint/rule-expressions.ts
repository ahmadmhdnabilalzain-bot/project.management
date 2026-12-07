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
  /** Set for a computed field: the node of the dependency graph. */
  readonly computedKey?: string;
}

/**
 * Design §2.6 item 4: every expression parses, type-checks within the budgets, names fields
 * and functions that exist, has the right result type, and computed fields have no cycle.
 */
export const expressionRule: LintRule = ({ definition, options }) => {
  const limits = options.exprLimits ?? DEFAULT_EXPR_LIMITS;
  const issues: LintIssue[] = [];
  const graph = new Map<string, readonly string[]>();
  const computedPaths = new Map<string, Path>();

  for (const site of expressionSites(definition)) {
    const parsed = parseSite(site, limits, issues);
    if (parsed === undefined) continue;
    if (site.computedKey !== undefined) {
      graph.set(
        site.computedKey,
        collectRefs(parsed).map((ref) => ref.field),
      );
      computedPaths.set(site.computedKey, site.path);
    }
  }

  const order = orderByDependencies(graph);
  if (!order.ok) {
    const first = order.cycle[0] ?? '';
    issues.push(
      issue(
        LINT_CODES.computedCycle,
        computedPaths.get(first) ?? [],
        `Computed fields depend on each other: ${order.cycle.join(' -> ')}`,
        { cycle: order.cycle.join(' -> ') },
      ),
    );
  }
  return issues;
};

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
    } else if (site.computedKey !== undefined && !resultFits(parsed, type, site.expected)) {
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
      computedKey: field.key,
    });
  }
  return sites;
}
