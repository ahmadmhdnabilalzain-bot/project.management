import { sql } from 'drizzle-orm';
import {
  check,
  foreignKey,
  integer,
  pgPolicy,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { grtAttachments } from '../../database/schema/attachments.js';
import { currentPartyOrgId, currentProjectId } from '../../database/schema/current-scope.js';
import { currentTenantId } from '../../database/schema/current-tenant.js';
import { projects } from '../../database/schema/projects.js';
import { leasedJobColumns } from '../../events/consumers/leased-job-store.js';
import { APP_ROLE } from '../../grants/grant-roles.js';
import { grtWritePolicies } from '../../grants/grt-table.js';

/**
 * The canonical copy of a file on a grant-protected record (class GRT, a satellite like
 * `grt_attachments`): one job per file, visible to whoever holds the parent record, changed only
 * by the company whose file it is. The migration adds the guard trigger.
 */
export const grtDocumentJobs = pgTable(
  'grt_document_jobs',
  {
    ...leasedJobColumns(),
    tenantId: uuid('tenant_id').notNull(),
    projectId: uuid('project_id').notNull(),
    recordType: text('record_type').notNull(),
    recordId: uuid('record_id').notNull(),
    /** The uploaded file; the job copies it and never changes it. */
    attachmentId: uuid('attachment_id')
      .notNull()
      .references(() => grtAttachments.id, { onDelete: 'restrict' }),
    requestedOrgId: uuid('requested_org_id').notNull(),
    sourceSha256: text('source_sha256').notNull(),
    resultAttachmentId: uuid('result_attachment_id').references(() => grtAttachments.id, {
      onDelete: 'restrict',
    }),
    resultSha256: text('result_sha256'),
    /** Layers of the source that were off, so the reviewer can be told. */
    hiddenLayers: integer('hidden_layers'),
    /** Marks a viewer may show that the copy does not, for the same reason. */
    omittedMarks: integer('omitted_marks'),
    /** Pages of the copy. Null on a copy made before pages were counted. */
    pageCount: integer('page_count'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    /** How often the copy was asked for: the version of the event that asks. */
    requests: integer('requests').notNull().default(1),
    requestedAt: timestamp('requested_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => {
    const scope = sql`${table.tenantId} = ${currentTenantId} and ${table.projectId} = ${currentProjectId}`;
    const granted = sql`${scope} and exists (
      select 1 from record_party_grant g
      where g.tenant_id = ${table.tenantId}
        and g.project_id = ${table.projectId}
        and g.record_type = ${table.recordType}
        and g.record_id = ${table.recordId}
        and g.org_id = ${currentPartyOrgId}
    )`;
    return [
      foreignKey({
        name: 'grt_document_jobs_project_fk',
        columns: [table.tenantId, table.projectId],
        foreignColumns: [projects.tenantId, projects.id],
      }).onDelete('restrict'),
      uniqueIndex('grt_document_jobs_attachment_uq').on(table.attachmentId),
      check('grt_document_jobs_page_count_positive', sql`${table.pageCount} > 0`),
      check('grt_document_jobs_requests_positive', sql`${table.requests} > 0`),
      check(
        'grt_document_jobs_status_valid',
        sql`${table.status} in ('queued', 'running', 'succeeded', 'failed')`,
      ),
      check(
        'grt_document_jobs_record_type_format',
        sql`${table.recordType} ~ '^[a-z][a-z0-9_]{1,62}$'`,
      ),
      check(
        'grt_document_jobs_source_sha256_format',
        sql`${table.sourceSha256} ~ '^[0-9a-f]{64}$'`,
      ),
      check(
        'grt_document_jobs_result_sha256_format',
        sql`${table.resultSha256} ~ '^[0-9a-f]{64}$'`,
      ),
      check(
        'grt_document_jobs_failure_code_format',
        sql`${table.failureCode} ~ '^[A-Z][A-Z0-9_]{2,63}$'`,
      ),
      pgPolicy('tenant_project_scope', {
        as: 'permissive',
        for: 'all',
        to: APP_ROLE,
        using: scope,
        withCheck: scope,
      }),
      pgPolicy('grt_record_grant', {
        as: 'restrictive',
        for: 'all',
        to: APP_ROLE,
        using: granted,
        withCheck: sql`${granted} and ${table.requestedOrgId} = ${currentPartyOrgId}`,
      }),
      ...grtWritePolicies(),
    ];
  },
).enableRLS();
