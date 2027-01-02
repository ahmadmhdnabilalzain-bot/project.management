import { type AnyColumn, and, desc, sql, type SQL } from 'drizzle-orm';
import type { InstantPosition } from '../../platform/http/cursor/instant-position.js';

/** Newest first, by creation and then id: the one order of every purchasing list. */
export const newestFirst = (createdAt: AnyColumn, id: AnyColumn) => [desc(createdAt), desc(id)];

export const olderThan = (
  createdAt: AnyColumn,
  id: AnyColumn,
  after: InstantPosition | undefined,
): SQL | undefined =>
  after === undefined
    ? undefined
    : and(sql`(${createdAt}, ${id}) < (${after.at}::timestamptz, ${after.id}::uuid)`);

export interface Page<Row> {
  readonly rows: readonly Row[];
  readonly next: InstantPosition | null;
}

/** `rows` holds one more than `limit` when another page exists. */
export function pageOf<Row extends { readonly id: string; readonly at: string }>(
  rows: readonly Row[],
  limit: number,
): Page<Row> {
  const shown = rows.slice(0, limit);
  const last = shown.at(-1);
  return {
    rows: shown,
    next: rows.length > limit && last !== undefined ? { at: last.at, id: last.id } : null,
  };
}
