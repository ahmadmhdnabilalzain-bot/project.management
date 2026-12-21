/** The syntax tree. Plain frozen data: nothing in it is ever executed as host code. */
export type Node =
  | { readonly kind: 'num'; readonly value: number; readonly pos: number }
  | { readonly kind: 'str'; readonly value: string; readonly pos: number }
  | { readonly kind: 'bool'; readonly value: boolean; readonly pos: number }
  | { readonly kind: 'list'; readonly items: readonly Node[]; readonly pos: number }
  /** `field` or, for a projection, `rows.field`. `key` is the lookup key (`"rows.field"`). */
  | {
      readonly kind: 'ref';
      readonly key: string;
      readonly rows: string | undefined;
      readonly field: string;
      readonly pos: number;
    }
  | {
      readonly kind: 'call';
      readonly name: string;
      readonly args: readonly Node[];
      readonly pos: number;
    }
  | { readonly kind: 'unary'; readonly op: UnaryOp; readonly operand: Node; readonly pos: number }
  | {
      readonly kind: 'binary';
      readonly op: BinaryOp;
      readonly left: Node;
      readonly right: Node;
      readonly pos: number;
    };

export type UnaryOp = '!' | '-';
export type BinaryOp =
  '||' | '&&' | '==' | '!=' | '<' | '<=' | '>' | '>=' | 'in' | '+' | '-' | '*' | '/' | '%';

/** What an expression evaluates to. Civil dates are canonical `YYYY-MM-DD` strings. */
export type Scalar = number | string | boolean | null;
export type Value = Scalar | readonly Scalar[];

/** A parsed, size-checked expression. Opaque to callers: pass it to `evaluate`. */
export interface ParsedExpr {
  readonly source: string;
  readonly root: Node;
  readonly nodeCount: number;
}
