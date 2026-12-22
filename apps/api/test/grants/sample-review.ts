import { foreignKey, pgTable, text, unique, uuid } from 'drizzle-orm/pg-core';
import { generateDrizzleJson, generateMigration } from 'drizzle-kit/api';
import {
  grtChildDeclarationSql,
  grtChildPolicies,
  grtDeclarationSql,
  grtPolicies,
  grtRecordParentSql,
} from '../../src/platform/grants/grt-table.js';

/**
 * A record with a revision (a record type of its own, part of it) and a table of lines (parts with
 * no grant of their own), declared the way a module declares them. For the tests only.
 */
export const SHEET = 'sample_sheet';
export const SHEET_REVISION = 'sample_sheet_revision';

const columns = () => ({
  id: uuid('id').primaryKey(),
  tenantId: uuid('tenant_id').notNull(),
  projectId: uuid('project_id').notNull(),
});

export const sheets = pgTable('grt_sample_sheet', columns(), (table) => [
  unique('grt_sample_sheet_part_uq').on(table.tenantId, table.projectId, table.id),
  ...grtPolicies(table, SHEET),
]).enableRLS();

export const sheetRevisions = pgTable(
  'grt_sample_sheet_revision',
  { ...columns(), sheetId: uuid('sheet_id').notNull() },
  (table) => [
    foreignKey({
      name: 'grt_sample_sheet_revision_fk',
      columns: [table.tenantId, table.projectId, table.sheetId],
      foreignColumns: [sheets.tenantId, sheets.projectId, sheets.id],
    }),
    ...grtPolicies(table, SHEET_REVISION),
  ],
).enableRLS();

export const sheetLines = pgTable(
  'grt_sample_sheet_line',
  { ...columns(), sheetId: uuid('sheet_id').notNull(), body: text('body').notNull() },
  (table) => [
    foreignKey({
      name: 'grt_sample_sheet_line_fk',
      columns: [table.tenantId, table.projectId, table.sheetId],
      foreignColumns: [sheets.tenantId, sheets.projectId, sheets.id],
    }),
    ...grtChildPolicies({ ...table, parentId: table.sheetId }, SHEET),
  ],
).enableRLS();

/** The tables' migration, statement by statement: DDL, then the declarations. */
export async function sampleReviewSql(): Promise<string> {
  type Snapshot = Parameters<typeof generateMigration>[0];
  const empty: unknown = generateDrizzleJson({});
  const current: unknown = generateDrizzleJson({ sheets, sheetRevisions, sheetLines });
  const statements = await generateMigration(empty as Snapshot, current as Snapshot);
  const split = (text_: string) => text_.split('\n--> statement-breakpoint\n');
  return [
    ...statements,
    ...split(grtDeclarationSql('grt_sample_sheet', SHEET)),
    ...split(grtDeclarationSql('grt_sample_sheet_revision', SHEET_REVISION)),
    grtRecordParentSql(SHEET_REVISION, SHEET, 'sheet_id'),
    ...split(grtChildDeclarationSql('grt_sample_sheet_line', SHEET, 'sheet_id')),
    'GRANT SELECT, INSERT, UPDATE ON grt_sample_sheet, grt_sample_sheet_revision, grt_sample_sheet_line TO pm_app;',
  ].join('\n');
}
