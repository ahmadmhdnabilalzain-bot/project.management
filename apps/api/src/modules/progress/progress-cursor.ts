import { z } from 'zod';
import type { CursorList } from '../../platform/http/cursor/signed-cursor.js';

/** The position of a node among its siblings: `(sortOrder, code)`, unique per parent. */
export interface NodePosition {
  readonly sortOrder: number;
  readonly code: string;
}

export const NODE_CURSOR: CursorList<NodePosition> = {
  name: 'progress.nodes',
  sort: 'sortOrder,code',
  position: z.strictObject({ sortOrder: z.number().int(), code: z.string() }),
};

export function isAfterCursor(node: NodePosition, cursor: NodePosition): boolean {
  if (node.sortOrder !== cursor.sortOrder) return node.sortOrder > cursor.sortOrder;
  return node.code > cursor.code;
}
