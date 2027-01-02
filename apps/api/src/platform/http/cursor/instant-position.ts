import { type AnyColumn, type SQL, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { CursorList, CursorScope } from './signed-cursor.js';

/** A keyset position in a list ordered by an instant, with the id as tie-breaker. */
export interface InstantPosition {
  /** UTC with microseconds, as the database holds it: milliseconds would skip rows. */
  readonly at: string;
  readonly id: string;
}

const INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/;

export const instantList = (name: string, sort: string): CursorList<InstantPosition> => ({
  name,
  sort,
  position: z.strictObject({ at: z.string().regex(INSTANT), id: z.uuid() }),
});

/** The column of an instant as `InstantPosition.at` carries it. */
export const exactInstant = (column: AnyColumn | SQL): SQL<string> =>
  sql<string>`to_char(${column} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;

/** What a list cursor is bound to: the tenant and everything the request filters by. */
export function listScope(
  tenantId: string,
  { limit: _limit, cursor: _cursor, ...filters }: Readonly<Record<string, unknown>>,
): CursorScope {
  return {
    tenantId,
    filters: Object.fromEntries(
      Object.entries(filters).map(([name, value]) => [
        name,
        value === undefined ? undefined : JSON.stringify(value),
      ]),
    ),
  };
}
