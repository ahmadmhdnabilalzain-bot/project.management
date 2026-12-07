import { z } from 'zod';
import { WORKFLOW_RULES, WorkflowRuleError } from './errors.js';

/**
 * The closed condition language of a step's `when` (ADR-0014 D2). A condition reads values
 * only through paths in one grammar, and there is no scripting, so a template cannot run code.
 */

export const MAX_PATH_SEGMENTS = 4;
export const MAX_PATH_LENGTH = 80;
export const MAX_CONDITION_DEPTH = 6;
export const MAX_CONDITION_NODES = 50;
export const MAX_IN_LIST_LENGTH = 20;
export const MAX_SEGMENT_LENGTH = 40;

export const PATH_ROOTS = ['facts', 'commercial', 'threshold', 'steps'] as const;
export type PathRoot = (typeof PATH_ROOTS)[number];

const SEGMENT = /^[A-Za-z][A-Za-z0-9]*$/;
const PATH_START = /^(facts|commercial|threshold|steps)\./;
const STEP_LEAVES = new Set(['outcome', 'decided']);

export type Scalar = string | number | boolean;
export type Operand = Scalar;

export type Condition =
  | { readonly eq: readonly [Operand, Operand] }
  | { readonly ne: readonly [Operand, Operand] }
  | { readonly gt: readonly [Operand, Operand] }
  | { readonly gte: readonly [Operand, Operand] }
  | { readonly lt: readonly [Operand, Operand] }
  | { readonly lte: readonly [Operand, Operand] }
  | { readonly in: readonly [Operand, readonly Scalar[]] }
  | { readonly and: readonly Condition[] }
  | { readonly or: readonly Condition[] }
  | { readonly not: Condition };

const scalar = z.union([z.string().max(64), z.number().int(), z.boolean()]);
const pair = z.tuple([scalar, scalar]);

export const conditionSchema: z.ZodType<Condition> = z.lazy(() =>
  z.union([
    z.strictObject({ eq: pair }),
    z.strictObject({ ne: pair }),
    z.strictObject({ gt: pair }),
    z.strictObject({ gte: pair }),
    z.strictObject({ lt: pair }),
    z.strictObject({ lte: pair }),
    z.strictObject({ in: z.tuple([scalar, z.array(scalar).min(1).max(MAX_IN_LIST_LENGTH)]) }),
    z.strictObject({ and: z.array(conditionSchema).min(1).max(MAX_CONDITION_NODES) }),
    z.strictObject({ or: z.array(conditionSchema).min(1).max(MAX_CONDITION_NODES) }),
    z.strictObject({ not: conditionSchema }),
  ]),
);

/** True when a string operand is a path (it starts with a root and a dot). Any other string is a literal code. */
export function isPath(operand: Operand): operand is string {
  return typeof operand === 'string' && PATH_START.test(operand);
}

export interface ParsedPath {
  readonly root: PathRoot;
  readonly segments: readonly string[];
}

/** Why a path is not in the grammar, or null when it is. */
export function pathProblem(path: string): string | null {
  if (path.length > MAX_PATH_LENGTH) {
    return `the path is longer than ${String(MAX_PATH_LENGTH)} characters`;
  }
  const parts = path.split('.');
  if (parts.length > MAX_PATH_SEGMENTS) {
    return `the path has more than ${String(MAX_PATH_SEGMENTS)} segments`;
  }
  const [root, ...segments] = parts;
  if (!PATH_ROOTS.includes(root as PathRoot) || segments.length === 0) {
    return 'the path needs a root and at least one segment';
  }
  if (segments.some((segment) => !SEGMENT.test(segment) || segment.length > MAX_SEGMENT_LENGTH)) {
    return 'a segment is not camelCase letters and digits';
  }
  if (root === 'steps' && (segments.length !== 2 || !STEP_LEAVES.has(segments[1] ?? ''))) {
    return 'a steps path is steps.<stepKey>.outcome or steps.<stepKey>.decided';
  }
  return null;
}

export function parsePath(path: string): ParsedPath {
  const problem = pathProblem(path);
  if (problem !== null) {
    throw new WorkflowRuleError(
      WORKFLOW_RULES.templateInvalid,
      `Invalid condition path: ${problem}.`,
      {
        path,
      },
    );
  }
  const [root, ...segments] = path.split('.');
  return { root: root as PathRoot, segments };
}

/** The two operands of a comparison condition. */
function comparisonPair(condition: Condition): readonly [Operand, Operand] | null {
  if ('eq' in condition) return condition.eq;
  if ('ne' in condition) return condition.ne;
  if ('gt' in condition) return condition.gt;
  if ('gte' in condition) return condition.gte;
  if ('lt' in condition) return condition.lt;
  if ('lte' in condition) return condition.lte;
  return null;
}

/** Every operand a condition can read as a path, in order, for validation and for finding which roots it reads. */
export function conditionOperands(condition: Condition): readonly Operand[] {
  if ('and' in condition) return condition.and.flatMap(conditionOperands);
  if ('or' in condition) return condition.or.flatMap(conditionOperands);
  if ('not' in condition) return conditionOperands(condition.not);
  if ('in' in condition) return [condition.in[0]];
  return comparisonPair(condition) ?? [];
}

/** The paths a condition reads. */
export function conditionPaths(condition: Condition): readonly string[] {
  return conditionOperands(condition).filter(isPath);
}

export function conditionRoots(condition: Condition): ReadonlySet<PathRoot> {
  return new Set(conditionPaths(condition).map((path) => parsePath(path).root));
}

export interface ConditionMeasure {
  readonly depth: number;
  readonly nodes: number;
}

export function measureCondition(condition: Condition): ConditionMeasure {
  if ('and' in condition || 'or' in condition) {
    const children = 'and' in condition ? condition.and : condition.or;
    const measured = children.map(measureCondition);
    return {
      depth: 1 + Math.max(...measured.map((m) => m.depth)),
      nodes: 1 + measured.reduce((sum, m) => sum + m.nodes, 0),
    };
  }
  if ('not' in condition) {
    const inner = measureCondition(condition.not);
    return { depth: 1 + inner.depth, nodes: 1 + inner.nodes };
  }
  return { depth: 1, nodes: 1 };
}

/** What a condition can read. `steps` is the current cycle's decisions, keyed by step key. */
export interface ConditionContext {
  readonly facts: Readonly<Record<string, Scalar>>;
  readonly commercial?: Readonly<Record<string, Scalar>>;
  readonly threshold?: Readonly<Record<string, Scalar>>;
  readonly steps: Readonly<
    Record<string, { readonly outcome: string | null; readonly decided: boolean }>
  >;
}

function lookup(path: string, context: ConditionContext): Scalar {
  const { root, segments } = parsePath(path);
  let found: Scalar | undefined;
  if (root === 'steps') {
    const [stepKey = '', leaf = ''] = segments;
    const step = context.steps[stepKey];
    found = leaf === 'decided' ? step?.decided : (step?.outcome ?? undefined);
  } else {
    found = context[root]?.[segments.join('.')];
  }
  if (found === undefined) {
    // A missing fact must never silently skip an approval step (fail closed): the module supplied too little.
    throw new WorkflowRuleError(
      WORKFLOW_RULES.factMissing,
      'A condition names a fact that was not supplied.',
      {
        path,
      },
    );
  }
  return found;
}

function resolve(operand: Operand, context: ConditionContext): Scalar {
  return isPath(operand) ? lookup(operand, context) : operand;
}

function compare(op: 'gt' | 'gte' | 'lt' | 'lte', left: Scalar, right: Scalar): boolean {
  if (typeof left !== 'number' || typeof right !== 'number') {
    throw new WorkflowRuleError(
      WORKFLOW_RULES.templateInvalid,
      'An ordering comparison needs two numbers.',
      {
        op,
      },
    );
  }
  if (op === 'gt') return left > right;
  if (op === 'gte') return left >= right;
  return op === 'lt' ? left < right : left <= right;
}

/** Evaluates a condition. Throws `FACT_MISSING` when a path has no value. */
export function evaluateCondition(condition: Condition, context: ConditionContext): boolean {
  if ('and' in condition) return condition.and.every((child) => evaluateCondition(child, context));
  if ('or' in condition) return condition.or.some((child) => evaluateCondition(child, context));
  if ('not' in condition) return !evaluateCondition(condition.not, context);
  if ('in' in condition) {
    const [operand, list] = condition.in;
    return list.includes(resolve(operand, context));
  }
  const operands = comparisonPair(condition);
  if (operands === null) return false;
  const left = resolve(operands[0], context);
  const right = resolve(operands[1], context);
  if ('eq' in condition) return left === right;
  if ('ne' in condition) return left !== right;
  if ('gt' in condition) return compare('gt', left, right);
  if ('gte' in condition) return compare('gte', left, right);
  return 'lt' in condition ? compare('lt', left, right) : compare('lte', left, right);
}
