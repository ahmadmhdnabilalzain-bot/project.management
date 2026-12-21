import type pg from 'pg';
import type { TableClassViolation } from './table-class-fitness.js';

/** Schemas that are never application data: PostgreSQL's own, and drizzle's migration bookkeeping. */
export const NON_APPLICATION_SCHEMAS = ['pg_catalog', 'information_schema', 'pg_toast', 'drizzle'];

/**
 * Every application table is registered, global (reviewed RLS allowlist), or on the pending list;
 * and the pending list holds no table that is now classified, global, or gone.
 */
export async function unclassifiedViolations(
  pool: pg.Pool,
  input: {
    schemaFilter: readonly string[] | null;
    registered: ReadonlySet<string>;
    pending: Readonly<Record<string, string>>;
    globalTables: Readonly<Record<string, string>>;
  },
): Promise<TableClassViolation[]> {
  for (const [table, reason] of Object.entries(input.pending)) {
    if (reason.trim() === '') {
      throw new Error(`Unclassified-table pending entry "${table}" needs a reason.`);
    }
  }
  const { rows } = await pool.query<{ qualified_name: string }>(
    `select n.nspname || '.' || c.relname as qualified_name
       from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where c.relkind in ('r', 'p')
        and n.nspname <> all ($1::text[])
        and n.nspname not like 'pg\\_%'
        and ($2::text[] is null or n.nspname = any ($2::text[]))
      order by 1`,
    [NON_APPLICATION_SCHEMAS, input.schemaFilter],
  );
  const existing = new Set(rows.map((row) => row.qualified_name));
  const found: TableClassViolation[] = [];
  for (const table of existing) {
    if (
      !input.registered.has(table) &&
      !(table in input.globalTables) &&
      !(table in input.pending)
    ) {
      found.push({
        table,
        rule: 'table-unclassified',
        detail:
          'not in TABLE_CLASSES: classify it (TEN, WSH, GRT, PRV, CON or TND) in the migration that adds it, or list it as pending with a reason',
      });
    }
  }
  for (const table of Object.keys(input.pending)) {
    if (!existing.has(table) && input.schemaFilter === null) {
      found.push({
        table,
        rule: 'pending-entry-stale',
        detail: 'on the pending list but not in the database: delete the line',
      });
    } else if (input.registered.has(table) || table in input.globalTables) {
      found.push({
        table,
        rule: 'pending-entry-stale',
        detail: 'on the pending list but now classified: delete the line',
      });
    }
  }
  return found;
}
