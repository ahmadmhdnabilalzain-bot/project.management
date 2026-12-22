import type { BinaryOp, Node, ParsedExpr } from './ast.js';
import { EXPR_ERROR_CODES, ExprError } from './errors.js';
import { assertParsedLimits, DEFAULT_EXPR_LIMITS, type ExprLimits } from './limits.js';
import { KEYWORDS, tokenize, type Token } from './tokenizer.js';

/** Binding power per binary operator: higher binds tighter. All are left-associative. */
const BINARY_POWER: Readonly<Record<string, number>> = Object.freeze({
  '||': 1,
  or: 1,
  '&&': 2,
  and: 2,
  '==': 3,
  '!=': 3,
  '<': 4,
  '<=': 4,
  '>': 4,
  '>=': 4,
  in: 4,
  '+': 5,
  '-': 5,
  '*': 6,
  '/': 6,
  '%': 6,
});

/** Word operators are spelled out in the grammar; the AST only knows the symbol form. */
const OPERATOR_ALIAS: Readonly<Record<string, BinaryOp>> = Object.freeze({ or: '||', and: '&&' });

/**
 * Parses one expression. Order of checks: length, then syntax, then node count, then
 * depth, so a hostile input is rejected as cheaply as possible (design §2.5.7).
 */
export function parse(source: string, limits: ExprLimits = DEFAULT_EXPR_LIMITS): ParsedExpr {
  assertParsedLimits(limits);
  if (source.length > limits.maxExpressionLength) {
    throw new ExprError(EXPR_ERROR_CODES.tooLong, 'Expression is too long', {
      params: { limit: limits.maxExpressionLength, actual: source.length },
    });
  }
  const parser = new Parser(tokenize(source), limits);
  const root = parser.parseAll();
  assertTreeDepth(root, limits.maxDepth);
  return Object.freeze({ source, root, nodeCount: parser.nodeCount });
}

class Parser {
  nodeCount = 0;
  private index = 0;

  constructor(
    private readonly tokens: readonly Token[],
    private readonly limits: ExprLimits,
  ) {}

  parseAll(): Node {
    const root = this.parseExpression(0, 1);
    const trailing = this.peek();
    if (trailing.kind !== 'end') throw this.unexpected(trailing);
    return root;
  }

  private parseExpression(minPower: number, level: number): Node {
    this.assertLevel(level);
    let left = this.parseUnary(level);
    for (;;) {
      const token = this.peek();
      const power = this.binaryPower(token);
      if (power === undefined || power <= minPower) return left;
      this.index += 1;
      const right = this.parseExpression(power, level + 1);
      const op = OPERATOR_ALIAS[token.text] ?? (token.text as BinaryOp);
      left = this.node({ kind: 'binary', op, left, right, pos: token.pos });
    }
  }

  private parseUnary(level: number): Node {
    this.assertLevel(level);
    const token = this.peek();
    const isNegation = token.kind === 'punct' && (token.text === '!' || token.text === '-');
    const isNot = token.kind === 'ident' && token.text === 'not';
    if (!isNegation && !isNot) return this.parsePrimary(level);
    this.index += 1;
    const operand = this.parseUnary(level + 1);
    return this.node({
      kind: 'unary',
      op: isNot ? '!' : (token.text as '!' | '-'),
      operand,
      pos: token.pos,
    });
  }

  private parsePrimary(level: number): Node {
    const token = this.next();
    switch (token.kind) {
      case 'num':
        return this.node({ kind: 'num', value: token.value, pos: token.pos });
      case 'str':
        return this.node({ kind: 'str', value: token.text, pos: token.pos });
      case 'ident':
        return this.parseIdentifier(token, level);
      case 'punct':
        if (token.text === '(') return this.parseGroup(level);
        if (token.text === '[') return this.parseList(token, level);
        throw this.unexpected(token);
      case 'end':
        throw this.unexpected(token);
    }
  }

  private parseGroup(level: number): Node {
    const inner = this.parseExpression(0, level + 1);
    this.expectPunct(')');
    return inner;
  }

  private parseList(open: Token, level: number): Node {
    const items = this.parseSequence(']', level);
    return this.node({ kind: 'list', items, pos: open.pos });
  }

  private parseIdentifier(token: Token, level: number): Node {
    if (token.text === 'true' || token.text === 'false') {
      return this.node({ kind: 'bool', value: token.text === 'true', pos: token.pos });
    }
    if (KEYWORDS.has(token.text)) throw this.unexpected(token);
    const following = this.peek();
    if (following.kind === 'punct' && following.text === '(') {
      this.index += 1;
      const args = this.parseSequence(')', level);
      return this.node({ kind: 'call', name: token.text, args, pos: token.pos });
    }
    if (following.kind === 'punct' && following.text === '.') {
      this.index += 1;
      const field = this.next();
      if (field.kind !== 'ident' || KEYWORDS.has(field.text)) throw this.unexpected(field);
      return this.node({
        kind: 'ref',
        key: `${token.text}.${field.text}`,
        rows: token.text,
        field: field.text,
        pos: token.pos,
      });
    }
    return this.node({
      kind: 'ref',
      key: token.text,
      rows: undefined,
      field: token.text,
      pos: token.pos,
    });
  }

  /** Comma-separated expressions up to `close`, which this consumes. */
  private parseSequence(close: string, level: number): Node[] {
    const items: Node[] = [];
    const first = this.peek();
    if (first.kind === 'punct' && first.text === close) {
      this.index += 1;
      return items;
    }
    for (;;) {
      items.push(this.parseExpression(0, level + 1));
      const token = this.next();
      if (token.kind === 'punct' && token.text === close) return items;
      if (token.kind !== 'punct' || token.text !== ',') throw this.unexpected(token);
    }
  }

  private binaryPower(token: Token): number | undefined {
    if (token.kind !== 'punct' && token.kind !== 'ident') return undefined;
    return Object.hasOwn(BINARY_POWER, token.text) ? BINARY_POWER[token.text] : undefined;
  }

  private node(node: Node): Node {
    this.nodeCount += 1;
    if (this.nodeCount > this.limits.maxNodes) {
      throw new ExprError(EXPR_ERROR_CODES.tooComplex, 'Expression has too many nodes', {
        position: node.pos,
        params: { limit: this.limits.maxNodes },
      });
    }
    return Object.freeze(node);
  }

  private assertLevel(level: number): void {
    if (level > this.limits.maxDepth) {
      throw new ExprError(EXPR_ERROR_CODES.tooDeep, 'Expression is nested too deeply', {
        position: this.peek().pos,
        params: { limit: this.limits.maxDepth },
      });
    }
  }

  private peek(): Token {
    return this.tokens[this.index] ?? this.endToken();
  }

  private next(): Token {
    const token = this.peek();
    if (token.kind !== 'end') this.index += 1;
    return token;
  }

  /* v8 ignore start: unreachable, `tokenize` always ends with an `end` token and `next` never passes it. */
  private endToken(): Token {
    throw new ExprError(EXPR_ERROR_CODES.syntax, 'Unexpected end of expression');
  }
  /* v8 ignore stop */

  private expectPunct(text: string): void {
    const token = this.next();
    if (token.kind !== 'punct' || token.text !== text) throw this.unexpected(token);
  }

  private unexpected(token: Token): ExprError {
    const shown =
      token.kind === 'end'
        ? 'end of expression'
        : token.kind === 'str'
          ? 'string'
          : token.kind === 'num'
            ? 'number'
            : token.text;
    return new ExprError(EXPR_ERROR_CODES.syntax, `Unexpected ${shown}`, {
      position: token.pos,
      params: { token: shown },
    });
  }
}

/** Depth of the finished tree, measured without recursion so a deep chain cannot overflow the stack. */
function assertTreeDepth(root: Node, maxDepth: number): void {
  const stack: { node: Node; depth: number }[] = [{ node: root, depth: 1 }];
  for (let top = stack.pop(); top !== undefined; top = stack.pop()) {
    if (top.depth > maxDepth) {
      throw new ExprError(
        EXPR_ERROR_CODES.tooDeep,
        `Expression is nested too deeply: a chain of more than ${String(maxDepth)} operands counts as nesting. Split it, or write x == a or x == b as x in [a, b]`,
        {
          position: top.node.pos,
          params: { limit: maxDepth, hint: 'flat_chain_use_in_list' },
        },
      );
    }
    for (const child of childrenOf(top.node)) stack.push({ node: child, depth: top.depth + 1 });
  }
}

export function childrenOf(node: Node): readonly Node[] {
  switch (node.kind) {
    case 'list':
      return node.items;
    case 'call':
      return node.args;
    case 'unary':
      return [node.operand];
    case 'binary':
      return [node.left, node.right];
    default:
      return [];
  }
}
