/** The static types of the expression language (design §2.5.4). Civil dates are `YYYY-MM-DD` text at run time. */
export type ScalarType = 'number' | 'text' | 'boolean' | 'date';
/** `any` is the element type of an empty list literal. */
export type ExprType = ScalarType | { readonly list: ScalarType | 'any' };

/**
 * What an expression may name. Built by the definition lint from the field declarations:
 * `fields` are the keys in scope, `rows` maps each repeating section to its fields so that
 * `section.field` is a list projection. Anything not listed is an unknown reference.
 */
export interface ExprScope {
  readonly fields: ReadonlyMap<string, ExprType>;
  readonly rows: ReadonlyMap<string, ReadonlyMap<string, ScalarType>>;
}

export const LIST_ANY: ExprType = { list: 'any' };

export const isList = (type: ExprType): type is { readonly list: ScalarType | 'any' } =>
  typeof type === 'object';

export function describeType(type: ExprType): string {
  return isList(type) ? `list of ${type.list}` : type;
}

export function sameType(a: ExprType, b: ExprType): boolean {
  if (isList(a) || isList(b))
    return isList(a) && isList(b) && (a.list === b.list || a.list === 'any' || b.list === 'any');
  return a === b;
}
