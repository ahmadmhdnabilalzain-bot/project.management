import type { SelectedFields } from 'drizzle-orm/pg-core';
import { drizzle } from 'drizzle-orm/pg-proxy';
import * as schema from '../../src/platform/database/schema/index.js';
import type { TenantTransaction } from '../../src/platform/database/tenant-transaction.js';
import { createStub } from './create-stub.js';

export interface CapturedQuery {
  readonly sql: string;
  readonly params: readonly unknown[];
}

/**
 * A transaction stand-in that never touches a database: it records the SQL and
 * parameters Drizzle generates and answers every query with `rows` (default none).
 * Lets repository tests assert the exact predicates (compare-and-set, FOR SHARE)
 * without Postgres. CI's integration tests cover the real behaviour.
 */
export function captureSql(rows: readonly unknown[][] = []) {
  const queries: CapturedQuery[] = [];
  const db = drizzle(
    (sql, params) => {
      queries.push({ sql, params });
      return Promise.resolve({ rows: rows.map((row) => [...row]) });
    },
    { schema },
  );
  const tx = createStub<TenantTransaction>({
    select: (fields: SelectedFields) => db.select(fields),
    update: (table) => db.update(table),
    insert: (table) => db.insert(table),
    execute: (query) => db.execute(query),
  });
  return { tx, queries };
}
