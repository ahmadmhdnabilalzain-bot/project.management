import { z } from 'zod';

/**
 * Expression budgets (design §2.5.6). Product defaults; the API's config module may
 * override them. `parseExprLimits` is the only way to build an `ExprLimits`: the type is
 * branded, and `assertParsedLimits` refuses at run time an object it did not make, so a
 * copy with a raised cap cannot reach the parser. A bad value fails at start-up
 * (Standards §3).
 */
const positiveInt = z.number().int().positive().max(10_000_000);

/**
 * Hard caps on what configuration may raise the budgets to. The parser recurses once per
 * nesting level, so an unbounded `maxDepth` would turn a configuration mistake into a stack
 * overflow on tenant input. An override above a cap throws at start-up.
 */
export const MAX_DEPTH_CAP = 64;
export const MAX_EXPRESSION_LENGTH_CAP = 10_000;

export const exprLimitsSchema = z.strictObject({
  /** Characters in one expression. */
  maxExpressionLength: positiveInt.max(MAX_EXPRESSION_LENGTH_CAP).default(500),
  /** AST nodes in one expression. */
  maxNodes: positiveInt.default(200),
  /** Nesting depth, both of the parser's recursion and of the finished tree. */
  maxDepth: positiveInt.max(MAX_DEPTH_CAP).default(16),
  /** Interpreter steps in one evaluation. */
  maxSteps: positiveInt.default(10_000),
  /** Elements of a list literal or a projection. */
  maxListLength: positiveInt.default(1_000),
  /** Characters of any string an expression builds; an answer it passes on is not one. */
  maxStringLength: positiveInt.default(1_000),
  /** Hard ceiling on steps over a whole resolve pass (many evaluations). */
  maxPassSteps: positiveInt.default(1_000_000),
});

type ExprBudgets = z.infer<typeof exprLimitsSchema>;
declare const parsedLimits: unique symbol;
export type ExprLimits = Readonly<ExprBudgets> & { readonly [parsedLimits]: true };

const PARSED = new WeakSet<ExprLimits>();

/** Validates overrides and fills defaults. Throws a ZodError naming the bad key. */
export function parseExprLimits(overrides: Partial<ExprBudgets> = {}): ExprLimits {
  const limits = Object.freeze(exprLimitsSchema.parse(overrides, { jitless: true })) as ExprLimits;
  PARSED.add(limits);
  return limits;
}

/** A programmer error, not bad input, so it is not an `ExprError`. */
export function assertParsedLimits(limits: ExprLimits): void {
  if (!PARSED.has(limits)) {
    throw new TypeError('Expression limits must be built with parseExprLimits');
  }
}

export const DEFAULT_EXPR_LIMITS: ExprLimits = parseExprLimits();
