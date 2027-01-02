/**
 * One row per printed copy: which revision its QR code stands for. Class TEN, because a scan must
 * find the row before it knows the project; it holds ids and a hash, and nothing else. Rows are
 * only ever added: an old print keeps resolving, so it can say that it is superseded (R-34).
 */
import { sql } from 'drizzle-orm';
import { check, foreignKey, pgTable, text, timestamp, unique, uuid } from 'drizzle-orm/pg-core';
import { tenantIdColumn, tenantPolicy } from '../../../platform/database/schema/common.js';
import { drawingRevisions } from '../register/drawings.schema.js';

export const drawingScanTokens = pgTable(
  'drawing_scan_tokens',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: tenantIdColumn(),
    projectId: uuid('project_id').notNull(),
    revisionId: uuid('revision_id').notNull(),
    tokenHash: text('token_hash').notNull(),
    /** Who printed the copy. */
    createdBy: uuid('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique('drawing_scan_tokens_tenant_hash_uq').on(table.tenantId, table.tokenHash),
    foreignKey({
      name: 'drawing_scan_tokens_revision_fk',
      columns: [table.tenantId, table.projectId, table.revisionId],
      foreignColumns: [drawingRevisions.tenantId, drawingRevisions.projectId, drawingRevisions.id],
    }),
    check('drawing_scan_tokens_hash_valid', sql`${table.tokenHash} ~ '^[0-9a-f]{64}$'`),
    tenantPolicy(table),
  ],
).enableRLS();
