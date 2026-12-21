import type { Node, ParsedExpr } from './ast.js';
import { isCivilDate } from './civil-date.js';
import { EXPR_ERROR_CODES, ExprError } from './errors.js';
import {
  describeType,
  isList,
  LIST_ANY,
  sameType,
  type ExprScope,
  type ExprType,
  type ScalarType,
} from './expr-types.js';
import { findFunction } from './functions.js';

/**
 * Static type check (design §2.6 item 4). Returns the expression's type or throws the first
 * `ExprError`: unknown field (`EXPR_UNKNOWN_REF`), unknown function (`EXPR_UNKNOWN_FN`),
 * wrong argument count (`EXPR_ARITY`) or a type mismatch (`EXPR_TYPE`). A text literal in
 * civil-date form is accepted where a date is expected, because there is no date literal.
 */
export function checkExpr(expr: ParsedExpr, scope: ExprScope): ExprType {
  return typeOf(expr.root, scope);
}

/** True when an expression of type `type` may be stored where `expected` is declared. */
export function resultFits(expr: ParsedExpr, type: ExprType, expected: ExprType): boolean {
  return acceptable(expr.root, type, expected);
}

function typeOf(node: Node, scope: ExprScope): ExprType {
  switch (node.kind) {
    case 'num':
      return 'number';
    case 'str':
      return 'text';
    case 'bool':
      return 'boolean';
    case 'list':
      return listType(node, scope);
    case 'ref':
      return refType(node, scope);
    case 'call':
      return callType(node, scope);
    case 'unary':
      return expectOperand(
        node.operand,
        node.op === '!' ? 'boolean' : 'number',
        scope,
        `operator ${node.op}`,
      );
    case 'binary':
      return binaryType(node, scope);
  }
}

function refType(node: Extract<Node, { kind: 'ref' }>, scope: ExprScope): ExprType {
  const found =
    node.rows === undefined
      ? scope.fields.get(node.key)
      : projectionType(scope.rows.get(node.rows)?.get(node.field));
  if (found === undefined) {
    throw new ExprError(EXPR_ERROR_CODES.unknownRef, `Unknown field ${node.key}`, {
      position: node.pos,
      params: { name: node.key },
    });
  }
  return found;
}

const projectionType = (field: ScalarType | undefined): ExprType | undefined =>
  field === undefined ? undefined : { list: field };

function listType(node: Extract<Node, { kind: 'list' }>, scope: ExprScope): ExprType {
  let element: ScalarType | undefined;
  for (const item of node.items) {
    const type = typeOf(item, scope);
    if (isList(type)) throw mismatch('a single value', type, 'list item', item.pos);
    if (element === undefined) {
      element = type;
    } else if (!acceptable(item, type, element)) {
      throw mismatch(element, type, 'list item', item.pos);
    }
  }
  return element === undefined ? LIST_ANY : { list: element };
}

function binaryType(node: Extract<Node, { kind: 'binary' }>, scope: ExprScope): ExprType {
  const { op, left, right } = node;
  const context = `operator ${op}`;
  switch (op) {
    case '&&':
    case '||':
      expectOperand(left, 'boolean', scope, context);
      expectOperand(right, 'boolean', scope, context);
      return 'boolean';
    case '==':
    case '!=':
      comparable(node, scope, false);
      return 'boolean';
    case '<':
    case '<=':
    case '>':
    case '>=':
      comparable(node, scope, true);
      return 'boolean';
    case 'in':
      return membershipType(node, scope);
    case '+': {
      const leftType = typeOf(left, scope);
      if (leftType === 'text') {
        expectOperand(right, 'text', scope, context);
        return 'text';
      }
      expectOperand(left, 'number', scope, context);
      return expectOperand(right, 'number', scope, context);
    }
    default:
      expectOperand(left, 'number', scope, context);
      return expectOperand(right, 'number', scope, context);
  }
}

function comparable(
  node: Extract<Node, { kind: 'binary' }>,
  scope: ExprScope,
  ordered: boolean,
): void {
  const leftType = typeOf(node.left, scope);
  const rightType = typeOf(node.right, scope);
  const context = `operator ${node.op}`;
  if (isList(leftType)) throw mismatch('a single value', leftType, context, node.left.pos);
  if (isList(rightType)) throw mismatch('a single value', rightType, context, node.right.pos);
  if (ordered && leftType === 'boolean')
    throw mismatch('a number, text or date', leftType, context, node.left.pos);
  const ok =
    leftType === rightType ||
    acceptable(node.right, rightType, leftType) ||
    acceptable(node.left, leftType, rightType);
  if (!ok) throw mismatch(leftType, rightType, context, node.right.pos);
}

function membershipType(node: Extract<Node, { kind: 'binary' }>, scope: ExprScope): ExprType {
  const leftType = typeOf(node.left, scope);
  const rightType = typeOf(node.right, scope);
  if (isList(leftType)) throw mismatch('a single value', leftType, 'operator in', node.left.pos);
  if (!isList(rightType)) throw mismatch('a list', rightType, 'operator in', node.right.pos);
  if (
    rightType.list !== 'any' &&
    rightType.list !== leftType &&
    !acceptable(node.left, leftType, rightType.list)
  ) {
    throw mismatch(rightType.list, leftType, 'operator in', node.left.pos);
  }
  return 'boolean';
}

function expectOperand(
  node: Node,
  wanted: ScalarType,
  scope: ExprScope,
  context: string,
): ExprType {
  const type = typeOf(node, scope);
  if (!acceptable(node, type, wanted)) throw mismatch(wanted, type, context, node.pos);
  return wanted;
}

/** True when `type` satisfies `wanted`, including a civil-date text literal where a date is wanted. */
function acceptable(node: Node, type: ExprType, wanted: ExprType): boolean {
  if (sameType(type, wanted)) return true;
  return wanted === 'date' && node.kind === 'str' && isCivilDate(node.value);
}

function callType(node: Extract<Node, { kind: 'call' }>, scope: ExprScope): ExprType {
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
  return SIGNATURES[node.name]?.(node, scope) ?? failMissingSignature(node.name);
}

/** A function in the whitelist without a signature is a bug in this package, caught by a test. */
function failMissingSignature(name: string): never {
  throw new ExprError(EXPR_ERROR_CODES.unknownFn, `Function ${name} has no signature`, {
    params: { name },
  });
}

type Call = Extract<Node, { kind: 'call' }>;
type Signature = (call: Call, scope: ExprScope) => ExprType;

const args = (call: Call): readonly Node[] => call.args;
const at = (call: Call, index: number): Node => call.args[index] ?? call;

const numeric: Signature = (call, scope) => {
  for (const argument of args(call)) expectOperand(argument, 'number', scope, call.name);
  return 'number';
};

const numberList: Signature = (call, scope) => {
  const type = typeOf(at(call, 0), scope);
  if (!isList(type) || (type.list !== 'number' && type.list !== 'any')) {
    throw mismatch('a list of numbers', type, call.name, at(call, 0).pos);
  }
  return 'number';
};

/** `coalesce`: every argument has one type. A date-shaped text literal adopts the date type. */
const unify: Signature = (call, scope) => {
  const typed = args(call).map((node) => ({ node, type: typeOf(node, scope) }));
  const isDateShaped = (node: Node): boolean => node.kind === 'str' && isCivilDate(node.value);
  const target = (typed.find(({ node }) => !isDateShaped(node)) ?? typed[0])?.type ?? 'text';
  for (const { node, type } of typed) {
    if (!acceptable(node, type, target)) throw mismatch(target, type, call.name, node.pos);
  }
  return target;
};

const SIGNATURES: Readonly<Record<string, Signature | undefined>> = Object.freeze(
  Object.assign(Object.create(null) as Record<string, Signature>, {
    abs: numeric,
    min: numeric,
    max: numeric,
    round: (call, scope) => {
      numeric(call, scope);
      const digits = at(call, 1);
      if (
        digits.kind === 'num' &&
        (!Number.isInteger(digits.value) || digits.value < 0 || digits.value > 6)
      ) {
        throw new ExprError(
          EXPR_ERROR_CODES.range,
          'round digits must be a whole number from 0 to 6',
          {
            position: digits.pos,
            params: { function: 'round' },
          },
        );
      }
      return 'number';
    },
    sum: numberList,
    avg: numberList,
    count: (call, scope) => {
      const type = typeOf(at(call, 0), scope);
      if (!isList(type)) throw mismatch('a list', type, call.name, at(call, 0).pos);
      return 'number';
    },
    count_where: (call, scope) => {
      const subject = typeOf(at(call, 0), scope);
      const wanted = typeOf(at(call, 1), scope);
      if (isList(wanted)) throw mismatch('a single value', wanted, call.name, at(call, 1).pos);
      const element = isList(subject) ? subject.list : subject;
      if (element !== 'any' && !acceptable(at(call, 1), wanted, element)) {
        throw mismatch(element, wanted, call.name, at(call, 1).pos);
      }
      return 'number';
    },
    is_answered: (call, scope) => {
      typeOf(at(call, 0), scope);
      return 'boolean';
    },
    coalesce: unify,
    if: (call, scope) => {
      expectOperand(at(call, 0), 'boolean', scope, 'if condition');
      const whenTrue = typeOf(at(call, 1), scope);
      const whenFalse = typeOf(at(call, 2), scope);
      if (acceptable(at(call, 2), whenFalse, whenTrue)) return whenTrue;
      if (acceptable(at(call, 1), whenTrue, whenFalse)) return whenFalse;
      throw mismatch(whenTrue, whenFalse, 'if branches', at(call, 2).pos);
    },
    len: (call, scope) => {
      const type = typeOf(at(call, 0), scope);
      if (type !== 'text' && !isList(type))
        throw mismatch('text or a list', type, call.name, at(call, 0).pos);
      return 'number';
    },
    contains: (call, scope) => {
      expectOperand(at(call, 0), 'text', scope, call.name);
      expectOperand(at(call, 1), 'text', scope, call.name);
      return 'boolean';
    },
    date_diff_days: (call, scope) => {
      expectOperand(at(call, 0), 'date', scope, call.name);
      expectOperand(at(call, 1), 'date', scope, call.name);
      return 'number';
    },
    add_days: (call, scope) => {
      expectOperand(at(call, 0), 'date', scope, call.name);
      expectOperand(at(call, 1), 'number', scope, call.name);
      return 'date';
    },
  } satisfies Record<string, Signature>),
);

function mismatch(
  expected: string | { readonly list: ScalarType | 'any' },
  actual: ExprType,
  context: string,
  position: number,
): ExprError {
  const wanted = typeof expected === 'string' ? expected : describeType(expected);
  return new ExprError(
    EXPR_ERROR_CODES.type,
    `${context} expects ${wanted}, got ${describeType(actual)}`,
    {
      position,
      params: { expected: wanted, actual: describeType(actual), context },
    },
  );
}

export { describeType, type ExprScope, type ExprType, type ScalarType };
