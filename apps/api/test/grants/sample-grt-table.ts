import { pgTable, text, uuid } from 'drizzle-orm/pg-core';
import { generateDrizzleJson, generateMigration } from 'drizzle-kit/api';
import { grtDeclarationSql, grtPolicies } from '../../src/platform/grants/grt-table.js';

/**
 * A sample GRT table for the tests only, never in a migration. It is declared exactly as a module
 * declares its own: a Drizzle table that spreads `grtPolicies` and enables row-level security,
 * then a migration that forces row-level security and calls `grt_declare_table`. The DDL is
 * generated from the Drizzle schema by drizzle-kit, so the helper is proved end to end.
 */
export const SAMPLE_RECORD_TYPE = 'sample_note';
export const SAMPLE_TABLE = 'grt_sample_note';

export const sampleNote = pgTable(
  SAMPLE_TABLE,
  {
    id: uuid('id').primaryKey(),
    tenantId: uuid('tenant_id').notNull(),
    projectId: uuid('project_id').notNull(),
    title: text('title').notNull(),
  },
  (table) => [...grtPolicies(table, SAMPLE_RECORD_TYPE)],
).enableRLS();

/** The migration SQL of the sample table, as a module's migration would contain it. */
export async function sampleTableMigrationSql(): Promise<string> {
  // drizzle-kit's snapshot type does not resolve for the linter, so hold it as unknown and pass it through.
  type Snapshot = Parameters<typeof generateMigration>[0];
  const empty: unknown = generateDrizzleJson({});
  const current: unknown = generateDrizzleJson({ sampleNote });
  const statements = await generateMigration(empty as Snapshot, current as Snapshot);
  return [
    ...statements,
    ...grtDeclarationSql(SAMPLE_TABLE, SAMPLE_RECORD_TYPE).split('\n--> statement-breakpoint\n'),
    `GRANT SELECT, INSERT, UPDATE, DELETE ON "${SAMPLE_TABLE}" TO pm_app;`,
  ].join('\n');
}
