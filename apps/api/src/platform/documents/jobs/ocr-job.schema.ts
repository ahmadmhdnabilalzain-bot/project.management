import { sql } from 'drizzle-orm';
import {
  check,
  foreignKey,
  integer,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import { projects } from '../../database/schema/projects.js';
import { leasedJobColumns } from '../../events/consumers/leased-job-store.js';
import { parentColumns, satellitePolicies } from './text-job.schema.js';

/**
 * One job per batch of scanned pages of a file (class GRT, a satellite like `grt_text_jobs`). A
 * batch is short, so that a failure repeats little and other work runs between batches.
 */
export const grtOcrJobs = pgTable(
  'grt_ocr_jobs',
  {
    ...leasedJobColumns(),
    ...parentColumns(),
    sourceSha256: text('source_sha256').notNull(),
    /** The pages to read, ascending. */
    pages: integer('pages').array().notNull(),
    firstPage: integer('first_page').notNull(),
    /** Pages that passed a time or memory limit, for the operator. */
    unreadPages: integer('unread_pages').array(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: 'grt_ocr_jobs_project_fk',
      columns: [table.tenantId, table.projectId],
      foreignColumns: [projects.tenantId, projects.id],
    }).onDelete('restrict'),
    uniqueIndex('grt_ocr_jobs_batch_uq').on(table.attachmentId, table.firstPage),
    check(
      'grt_ocr_jobs_status_valid',
      sql`${table.status} in ('queued', 'running', 'succeeded', 'failed')`,
    ),
    check('grt_ocr_jobs_record_type_format', sql`${table.recordType} ~ '^[a-z][a-z0-9_]{1,62}$'`),
    check('grt_ocr_jobs_source_sha256_format', sql`${table.sourceSha256} ~ '^[0-9a-f]{64}$'`),
    check('grt_ocr_jobs_failure_code_format', sql`${table.failureCode} ~ '^[A-Z][A-Z0-9_]{2,63}$'`),
    check('grt_ocr_jobs_pages_present', sql`cardinality(${table.pages}) between 1 and 50`),
    ...satellitePolicies(table),
  ],
).enableRLS();
