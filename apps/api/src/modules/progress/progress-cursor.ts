import { z } from 'zod';
import { RequestValidationError } from '../../platform/errors/request-validation.error.js';

/** The position of a node among its siblings: `(sortOrder, code)`, unique per parent. */
export interface NodePosition {
  readonly sortOrder: number;
  readonly code: string;
}

const positionSchema = z.tuple([z.number().int(), z.string().max(200)]);

export function encodeNodeCursor({ sortOrder, code }: NodePosition): string {
  return Buffer.from(JSON.stringify([sortOrder, code])).toString('base64url');
}

export function decodeNodeCursor(cursor: string): NodePosition {
  let value: unknown;
  try {
    value = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
  }
  const parsed = positionSchema.safeParse(value);
  if (!parsed.success) {
    throw new RequestValidationError([{ path: 'cursor', message: 'Not a cursor of this list.' }]);
  }
  const [sortOrder, code] = parsed.data;
  return { sortOrder, code };
}

export function isAfterCursor(node: NodePosition, cursor: NodePosition): boolean {
  if (node.sortOrder !== cursor.sortOrder) return node.sortOrder > cursor.sortOrder;
  return node.code > cursor.code;
}
