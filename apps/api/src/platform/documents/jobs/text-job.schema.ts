import { sql, type SQL } from 'drizzle-orm';
import {
  boolean,
  check,
  foreignKey,
  integer,
  pgPolicy,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core';
import { grtAttachments } from '../../database/schema/attachments.js';
import { currentPartyOrgId, currentProjectId } from '../../database/schema/current-scope.js';
import { currentTenantId } from '../../database/schema/current-tenant.js';
import { projects } from '../../database/schema/projects.js';
import { leasedJobColumns } from '../../events/consumers/leased-job-store.js';
import { APP_ROLE } from '../../grants/grant-roles.js';
import { grtWritePolicies } from '../../grants/grt-table.js';

interface Satellite {
  readonly tenantId: AnyPgColumn;
  readonly projectId: AnyPgColumn;
  readonly recordType: AnyPgColumn;
  readonly recordId: AnyPgColumn;
  readonly requestedOrgId: AnyPgColumn;
}

/** Read by whoever holds the parent record, as the file is; changed by the company of the file. */
export function satellitePolicies(table: Satellite) {
  const scope: SQL = sql`${table.tenantId} = ${currentTenantId} and ${table.projectId} = ${currentProjectId}`;
  const granted = sql`${scope} and exists (
    select 1 from record_party_grant g
    where g.tenant_id = ${table.tenantId}
      and g.project_id = ${table.projectId}
      and g.record_type = ${table.recordType}
      and g.record_id = ${table.recordId}
      and g.org_id = ${currentPartyOrgId}
  )`;
  return [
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
}

export const parentColumns = () => ({
  tenantId: uuid('tenant_id').notNull(),
  projectId: uuid('project_id').notNull(),
  recordType: text('record_type').notNull(),
  recordId: uuid('record_id').notNull(),
  /** The file that is read: an Office upload, or the canonical copy of a PDF. */
  attachmentId: uuid('attachment_id')
    .notNull()
    .references(() => grtAttachments.id, { onDelete: 'restrict' }),
  requestedOrgId: uuid('requested_org_id').notNull(),
});

/** One job per file whose text is wanted (class GRT, a satellite like `grt_attachments`). */
export const grtTextJobs = pgTable(
  'grt_text_jobs',
  {
    ...leasedJobColumns(),
    ...parentColumns(),
    sourceSha256: text('source_sha256').notNull(),
    pageCount: integer('page_count'),
    /** Something of the file was left out for a limit. */
    truncated: boolean('truncated'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: 'grt_text_jobs_project_fk',
      columns: [table.tenantId, table.projectId],
      foreignColumns: [projects.tenantId, projects.id],
    }).onDelete('restrict'),
    uniqueIndex('grt_text_jobs_attachment_uq').on(table.attachmentId),
    check(
      'grt_text_jobs_status_valid',
      sql`${table.status} in ('queued', 'running', 'succeeded', 'failed')`,
    ),
    check('grt_text_jobs_record_type_format', sql`${table.recordType} ~ '^[a-z][a-z0-9_]{1,62}$'`),
    check('grt_text_jobs_source_sha256_format', sql`${table.sourceSha256} ~ '^[0-9a-f]{64}$'`),
    check(
      'grt_text_jobs_failure_code_format',
      sql`${table.failureCode} ~ '^[A-Z][A-Z0-9_]{2,63}$'`,
    ),
    ...satellitePolicies(table),
  ],
).enableRLS();

/** The text of a file, page by page in short parts, for search (ADR-0016 section 4). */
export const grtDocumentPages = pgTable(
  'grt_document_pages',
  {
    ...parentColumns(),
    pageNo: integer('page_no').notNull(),
    /** A long page is kept in parts, so that a search reads a bounded amount of it. */
    partNo: integer('part_no').notNull(),
    body: text('body').notNull(),
  },
  (table) => [
    primaryKey({
      name: 'grt_document_pages_pk',
      columns: [table.attachmentId, table.pageNo, table.partNo],
    }),
    foreignKey({
      name: 'grt_document_pages_project_fk',
      columns: [table.tenantId, table.projectId],
      foreignColumns: [projects.tenantId, projects.id],
    }).onDelete('restrict'),
    check('grt_document_pages_page_positive', sql`${table.pageNo} > 0 and ${table.partNo} > 0`),
    check(
      'grt_document_pages_record_type_format',
      sql`${table.recordType} ~ '^[a-z][a-z0-9_]{1,62}$'`,
    ),
    ...satellitePolicies(table),
  ],
).enableRLS();
