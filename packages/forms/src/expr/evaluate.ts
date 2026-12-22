import type { BinaryOp, Node, ParsedExpr, Scalar, Value } from './ast.js';
import { EXPR_ERROR_CODES, ExprError } from './errors.js';
import { findFunction, type FnContext } from './functions.js';
import { assertParsedLimits, DEFAULT_EXPR_LIMITS, type ExprLimits } from './limits.js';
import { asCondition, finite, isValue, typeError, typeName } from './values.js';

/** Field values by lookup key: `"field"`, or `"rows.field"` for a projection (a list). */
export type ExprEnv = ReadonlyMap<string, Value>;
/** All the evaluator reads: a row's scope is a view over two maps, not a copy. */
export type ExprLookup = Pick<ExprEnv, 'has' | 'get'>;

/** Shared across the evaluations of one resolve pass, to enforce its hard ceiling. */
export interface StepMeter {
  readonly limit: number;
  readonly used: number;
  charge(steps: number): void;
}

export function createStepMeter(limit: number = DEFAULT_EXPR_LIMITS.maxPassSteps): StepMeter {
  let used = 0;
  return {
    limit,
    get used() {
      return used;
    },
    charge(steps) {
      used += steps;
      if (used > limit) {
        throw new ExprError(EXPR_ERROR_CODES.budget, 'Resolve pass exceeded its step ceiling', {
          params: { limit, budget: 'pass' },
        });
      }
    },
  };
}

export interface EvaluateOptions {
  readonly limits?: ExprLimits;
  readonly meter?: StepMeter;
}

/** Evaluates a parsed expression. Pure: the same expression and environment give the same value. */
export function evaluate(expr: ParsedExpr, env: ExprLookup, options: EvaluateOptions = {}): Value {
  const limits = options.limits ?? DEFAULT_EXPR_LIMITS;
  assertParsedLimits(limits);
  return new Interpreter(env, limits, options.meter).run(expr.root);
}

/** For `visibleWhen`, `requiredWhen`: a null result means false, a non-boolean is an error. */
export function evaluateCondition(
  expr: ParsedExpr,
  env: ExprLookup,
  options: EvaluateOptions = {},
): boolean {
  return asCondition(evaluate(expr, env, options), 'condition');
}

class Interpreter {
  private steps = 0;
  private readonly context: FnContext;

  constructor(
    private readonly env: ExprLookup,
    private readonly limits: ExprLimits,
    private readonly meter: StepMeter | undefined,
  ) {
    this.context = {
      limits,
      charge: (steps) => {
        this.charge(steps);
      },
    };
  }

  run(root: Node): Value {
    return this.visit(root);
  }

  private charge(steps: number): void {
    this.steps += steps;
    if (this.steps > this.limits.maxSteps) {
      throw new ExprError(EXPR_ERROR_CODES.budget, 'Expression exceeded its step budget', {
        params: { limit: this.limits.maxSteps, budget: 'steps' },
      });
    }
    this.meter?.charge(steps);
  }

  private visit(node: Node): Value {
    this.charge(1);
    switch (node.kind) {
      case 'num':
      case 'str':
      case 'bool':
        return node.value;
      case 'list':
        return this.visitList(node);
      case 'ref':
        return this.visitRef(node);
      case 'call':
        return this.visitCall(node);
      case 'unary':
        return this.visitUnary(node);
      case 'binary':
        return this.visitBinary(node);
    }
  }

  private visitList(node: Extract<Node, { kind: 'list' }>): Value {
    this.assertListLength(node.items.length, node.pos);
    return node.items.map((item) => {
      const value = this.visit(item);
      if (Array.isArray(value)) throw typeError('a single value', value, 'list item', item.pos);
      return value as Scalar;
    });
  }

  private visitRef(node: Extract<Node, { kind: 'ref' }>): Value {
    if (!this.env.has(node.key)) {
      throw new ExprError(EXPR_ERROR_CODES.unknownRef, `Unknown field ${node.key}`, {
        position: node.pos,
        params: { name: node.key },
      });
    }
    const value = this.env.get(node.key) ?? null;
    if (!isValue(value))
      throw typeError('a primitive or a list of primitives', null, `field ${node.key}`, node.pos);
    if (Array.isArray(value)) {
      this.assertListLength(value.length, node.pos);
      this.charge(value.length);
    }
    return value;
  }

  private visitCall(node: Extract<Node, { kind: 'call' }>): Value {
    const fn = findFunction(node.name);
    if (fn === undefined) {
      throw new ExprError(EXPR_ERROR_CODES.unknownFn, `Unknown function ${node.name}`, {
        position: node.pos,
        params: { name: node.name },
      });
    }
    const count = node.args.length;
    if (count < fn.minArgs || (fn.maxArgs !== undefined && count > fn.maxArgs)) {
      throw new ExprError(
        EXPR_ERROR_CODES.arity,
        `${node.name} called with ${String(count)} arguments`,
        {
          position: node.pos,
          params: { name: node.name, min: fn.minArgs, max: fn.maxArgs ?? -1, actual: count },
        },
      );
    }
    const result =
      fn.kind === 'lazy'
        ? fn.run(
            node.args.map((argument) => () => this.visit(argument)),
            this.context,
          )
        : fn.run(
            node.args.map((argument) => this.visit(argument)),
            this.context,
          );
    this.assertProducedLength(result, node.pos);
    return result;
  }

  private visitUnary(node: Extract<Node, { kind: 'unary' }>): Value {
    const operand = this.visit(node.operand);
    if (node.op === '!') return !asCondition(operand, 'operator !');
    if (operand === null) return null;
    if (typeof operand !== 'number') throw typeError('a number', operand, 'unary -', node.pos);
    return finite(-operand, 'negation');
  }

  private visitBinary(node: Extract<Node, { kind: 'binary' }>): Value {
    if (node.op === '&&' || node.op === '||') return this.visitLogical(node);
    const left = this.visit(node.left);
    const right = this.visit(node.right);
    switch (node.op) {
      case '==':
      case '!=':
        return this.equality(node.op, left, right, node.pos);
      case '<':
      case '<=':
      case '>':
      case '>=':
        return this.relation(node.op, left, right, node.pos);
      case 'in':
        return this.membership(left, right, node.pos);
      default:
        return this.arithmetic(node.op, left, right, node.pos);
    }
  }

  /** Short-circuit: the right side is neither evaluated nor charged when the left decides. */
  private visitLogical(node: Extract<Node, { kind: 'binary' }>): Value {
    const left = asCondition(this.visit(node.left), `operator ${node.op}`);
    if (node.op === '&&' ? !left : left) return left;
    return asCondition(this.visit(node.right), `operator ${node.op}`);
  }

  private equality(op: '==' | '!=', left: Value, right: Value, pos: number): Value {
    if (left === null || right === null) return false;
    this.assertSameScalarType(left, right, `operator ${op}`, pos);
    return op === '==' ? left === right : left !== right;
  }

  private relation(op: '<' | '<=' | '>' | '>=', left: Value, right: Value, pos: number): Value {
    if (left === null || right === null) return false;
    this.assertSameScalarType(left, right, `operator ${op}`, pos);
    if (typeof left === 'boolean') throw typeError('a number or text', left, `operator ${op}`, pos);
    const a = left as number | string;
    const b = right as number | string;
    switch (op) {
      case '<':
        return a < b;
      case '<=':
        return a <= b;
      case '>':
        return a > b;
      case '>=':
        return a >= b;
    }
  }

  private membership(left: Value, right: Value, pos: number): Value {
    if (left === null || right === null) return false;
    if (Array.isArray(left)) throw typeError('a single value', left, 'operator in', pos);
    if (!Array.isArray(right)) throw typeError('a list', right, 'operator in', pos);
    this.charge(right.length);
    return right.some((item) => item === left);
  }

  private arithmetic(
    op: Exclude<BinaryOp, '&&' | '||' | '==' | '!=' | '<' | '<=' | '>' | '>=' | 'in'>,
    left: Value,
    right: Value,
    pos: number,
  ): Value {
    const concatenation = op === '+' && (typeof left === 'string' || typeof right === 'string');
    const kind = concatenation ? 'text' : 'a number';
    for (const operand of [left, right]) {
      if (operand !== null && typeof operand !== (concatenation ? 'string' : 'number')) {
        throw typeError(kind, operand, `operator ${op}`, pos);
      }
    }
    if (left === null || right === null) return null;
    if (concatenation) {
      const text = (left as string) + (right as string);
      this.assertStringLength(text.length, pos);
      return text;
    }
    const a = left as number;
    const b = right as number;
    switch (op) {
      case '+':
        return finite(a + b, 'addition');
      case '-':
        return finite(a - b, 'subtraction');
      case '*':
        return finite(a * b, 'multiplication');
      case '/':
        return b === 0 ? null : finite(a / b, 'division');
      default:
        return b === 0 ? null : finite(a % b, 'modulo');
    }
  }

  private assertSameScalarType(left: Value, right: Value, context: string, pos: number): void {
    if (Array.isArray(left)) throw typeError('a single value', left, context, pos);
    if (Array.isArray(right)) throw typeError('a single value', right, context, pos);
    if (typeof left !== typeof right) {
      throw new ExprError(
        EXPR_ERROR_CODES.type,
        `${context} cannot compare ${typeName(left)} with ${typeName(right)}`,
        {
          position: pos,
          params: { context, left: typeName(left), right: typeName(right) },
        },
      );
    }
  }

  private assertListLength(length: number, position: number): void {
    if (length > this.limits.maxListLength) {
      throw new ExprError(EXPR_ERROR_CODES.budget, 'List is too long', {
        position,
        params: { limit: this.limits.maxListLength, budget: 'list' },
      });
    }
  }

  private assertStringLength(length: number, position: number): void {
    if (length > this.limits.maxStringLength) {
      throw new ExprError(EXPR_ERROR_CODES.budget, 'Text is too long', {
        position,
        params: { limit: this.limits.maxStringLength, budget: 'string' },
      });
    }
  }

  private assertProducedLength(value: Value, position: number): void {
    if (typeof value === 'string') this.assertStringLength(value.length, position);
    if (Array.isArray(value)) this.assertListLength(value.length, position);
  }
}
