/**
 * Static rule of slice DC-0 (design 02 §2.2): a record's `ref` is written only from the return
 * value of `NumberingService.allocateNumber`, so no other file of the module may write one. The
 * rule reads the syntax tree and needs no table. It does not see raw SQL, spreads or
 * `Reflect.set`. Slice DC-1 tightens it to the real table and column names once they exist.
 */
import ts from 'typescript';

const PROPERTY = 'ref';

export interface RefWrite {
  readonly line: number;
  readonly text: string;
}

/** The expression inside any parentheses, casts and `!`, which change no value. */
function unwrap(node: ts.Expression): ts.Expression {
  return ts.isParenthesizedExpression(node) ||
    ts.isNonNullExpression(node) ||
    ts.isAsExpression(node) ||
    ts.isSatisfiesExpression(node)
    ? unwrap(node.expression)
    : node;
}

/** True when a key written as an expression spells `ref`, as in `['ref']` or `[('ref')]`. */
function spellsRef(key: ts.Expression): boolean {
  const value = unwrap(key);
  return ts.isStringLiteralLike(value) && value.text === PROPERTY;
}

/** The property name, when the source spells it out: `ref`, `'ref'` or `['ref']`. */
function nameOf(name: ts.PropertyName): string | undefined {
  if (ts.isIdentifier(name) || ts.isStringLiteralLike(name)) return name.text;
  if (ts.isComputedPropertyName(name) && spellsRef(name.expression)) return PROPERTY;
  return undefined;
}

/** True when assigning to `target` writes a `ref`, directly or through a destructuring pattern. */
function targetsRef(target: ts.Node): boolean {
  if (ts.isPropertyAccessExpression(target)) return target.name.text === PROPERTY;
  if (ts.isElementAccessExpression(target)) return spellsRef(target.argumentExpression);
  if (
    ts.isParenthesizedExpression(target) ||
    ts.isNonNullExpression(target) ||
    ts.isAsExpression(target) ||
    ts.isSatisfiesExpression(target) ||
    ts.isSpreadElement(target) ||
    ts.isSpreadAssignment(target)
  ) {
    return targetsRef(target.expression);
  }
  if (ts.isArrayLiteralExpression(target)) return target.elements.some(targetsRef);
  if (ts.isObjectLiteralExpression(target)) return target.properties.some(targetsRef);
  if (ts.isPropertyAssignment(target)) return targetsRef(target.initializer);
  return ts.isBinaryExpression(target) && targetsRef(target.left);
}

const isAssignment = (kind: ts.SyntaxKind): boolean =>
  kind >= ts.SyntaxKind.FirstAssignment && kind <= ts.SyntaxKind.LastAssignment;

const isStep = (kind: ts.SyntaxKind): boolean =>
  kind === ts.SyntaxKind.PlusPlusToken || kind === ts.SyntaxKind.MinusMinusToken;

/** True when `node` itself puts a value into a property called `ref`. */
function writesRef(node: ts.Node): boolean {
  if (ts.isShorthandPropertyAssignment(node)) return node.name.text === PROPERTY;
  // `constructor(public ref: string)` declares the property and writes the argument to it.
  if (ts.isParameter(node) && ts.isParameterPropertyDeclaration(node, node.parent)) {
    return ts.isIdentifier(node.name) && node.name.text === PROPERTY;
  }
  if (ts.isPropertyAssignment(node)) return nameOf(node.name) === PROPERTY;
  if (ts.isPropertyDeclaration(node)) {
    return node.initializer !== undefined && nameOf(node.name) === PROPERTY;
  }
  if (ts.isGetAccessor(node) || ts.isSetAccessor(node) || ts.isMethodDeclaration(node)) {
    return nameOf(node.name) === PROPERTY;
  }
  if (ts.isBinaryExpression(node)) {
    return isAssignment(node.operatorToken.kind) && targetsRef(node.left);
  }
  if (ts.isPrefixUnaryExpression(node) || ts.isPostfixUnaryExpression(node)) {
    return isStep(node.operator) && targetsRef(node.operand);
  }
  return (ts.isForOfStatement(node) || ts.isForInStatement(node)) && targetsRef(node.initializer);
}

/** The lines of `source` that write a `ref`. */
export function findRefWrites(source: string): RefWrite[] {
  const file = ts.createSourceFile('source.ts', source, ts.ScriptTarget.Latest, true);
  const lines = source.split('\n');
  const found = new Set<number>();
  const visit = (node: ts.Node): void => {
    if (writesRef(node)) {
      found.add(file.getLineAndCharacterOfPosition(node.getStart(file)).line);
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return [...found]
    .sort((a, b) => a - b)
    .map((line) => ({ line: line + 1, text: (lines[line] ?? '').trim() }));
}
