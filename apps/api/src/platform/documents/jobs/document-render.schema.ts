import { type SQL, sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
  check,
  foreignKey,
  integer,
  jsonb,
  pgPolicy,
  type PgPolicy,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { grtAttachments } from '../../database/schema/attachments.js';
import { projects } from '../../database/schema/projects.js';
import { users } from '../../database/schema/users.js';
import { leasedJobColumns } from '../../events/consumers/leased-job-store.js';
import type { FailureDetail } from '../../events/consumers/effect-failure.js';
import { currentPartyOrgId, currentProjectId } from '../../database/schema/current-scope.js';
import { currentTenantId } from '../../database/schema/current-tenant.js';
import { APP_ROLE } from '../../grants/grant-roles.js';
import { grtSatellitePolicies, grtWritePolicies } from '../../grants/grt-table.js';

/**
 * As `grtSatellitePolicies`, and a row is written only when `mayWrite` also holds: a company that
 * merely holds the record reads the job and cannot change it.
 */
function recordHolderPolicies(
  table: Record<'tenantId' | 'projectId' | 'recordType' | 'recordId', AnyPgColumn>,
  mayWrite: SQL,
): PgPolicy[] {
  const scope = sql`${table.tenantId} = ${currentTenantId} and ${table.projectId} = ${currentProjectId}`;
  const granted = sql`exists (select 1 from record_party_grant g where g.tenant_id = ${table.tenantId} and g.record_type = ${table.recordType} and g.record_id = ${table.recordId} and g.org_id = ${currentPartyOrgId})`;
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
      withCheck: sql`${granted} and ${mayWrite}`,
    }),
    ...grtWritePolicies(),
  ];
}

/**
 * A document the platform makes for a grant-protected record (class GRT, a satellite like
 * `grt_attachments`): one job per template, record and cause, so asking twice gives one. Whoever
 * holds the record reads the job; the module that owns the record decides what it is told
 * (docs/design/document-jobs.md §5). The migration adds the guard trigger.
 */
export const grtDocumentRenderJobs = pgTable(
  'grt_document_render_jobs',
  {
    ...leasedJobColumns(),
    /** Where a content error was: never the text. */
    failureDetail: jsonb('failure_detail').$type<FailureDetail>(),
    tenantId: uuid('tenant_id').notNull(),
    projectId: uuid('project_id').notNull(),
    recordType: text('record_type').notNull(),
    recordId: uuid('record_id').notNull(),
    template: text('template').notNull(),
    templateVersion: integer('template_version').notNull(),
    /** What the document follows from, such as a decision. */
    causeId: uuid('cause_id').notNull(),
    /** The file the document is drawn on, when it is made of one: one job for each. */
    sourceAttachmentId: uuid('source_attachment_id').references(() => grtAttachments.id, {
      onDelete: 'restrict',
    }),
    /** The step of an approval the cause belongs to: who may be told follows from it. */
    causeStepId: uuid('cause_step_id').notNull(),
    requestedOrgId: uuid('requested_org_id').notNull(),
    /** The person whose act asked for it: the generated file names them. */
    requestedBy: uuid('requested_by').notNull(),
    locale: text('locale').notNull(),
    resultAttachmentId: uuid('result_attachment_id').references(() => grtAttachments.id, {
      onDelete: 'restrict',
    }),
    resultSha256: text('result_sha256'),
    pageCount: integer('page_count'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    /** The first time it was asked for and every time it was asked again. */
    requests: integer('requests').notNull().default(1),
    requestedAt: timestamp('requested_at', { withTimezone: true }).notNull().defaultNow(),
    /** How often each company asked again, by organisation id: the limit is each company's own. */
    asksByOrg: jsonb('asks_by_org').$type<Record<string, number>>().notNull().default({}),
  },
  (table) => [
    foreignKey({
      name: 'grt_document_render_jobs_project_fk',
      columns: [table.tenantId, table.projectId],
      foreignColumns: [projects.tenantId, projects.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'grt_document_render_jobs_requested_by_fk',
      columns: [table.tenantId, table.requestedBy],
      foreignColumns: [users.tenantId, users.id],
    }).onDelete('restrict'),
    unique('grt_document_render_jobs_cause_uq')
      .on(table.tenantId, table.template, table.recordId, table.causeId, table.sourceAttachmentId)
      .nullsNotDistinct(),
    check(
      'grt_document_render_jobs_status_valid',
      sql`${table.status} in ('queued', 'running', 'succeeded', 'failed')`,
    ),
    check(
      'grt_document_render_jobs_record_type_format',
      sql`${table.recordType} ~ '^[a-z][a-z0-9_]{1,62}$'`,
    ),
    check(
      'grt_document_render_jobs_template_format',
      sql`${table.template} ~ '^[a-z][a-z0-9-]{1,62}$'`,
    ),
    check('grt_document_render_jobs_locale_valid', sql`${table.locale} in ('en', 'ar')`),
    check(
      'grt_document_render_jobs_result_sha256_format',
      sql`${table.resultSha256} ~ '^[0-9a-f]{64}$'`,
    ),
    check(
      'grt_document_render_jobs_failure_code_format',
      sql`${table.failureCode} ~ '^[A-Z][A-Z0-9_]{2,63}$'`,
    ),
    ...recordHolderPolicies(table, sql`${table.requestedOrgId} = ${currentPartyOrgId}`),
  ],
).enableRLS();

/**
 * The data a document is made from, taken in the transaction that asked for it, so that a later
 * change cannot alter the document (ADR-0017 D3). Written once. No route returns it.
 */
export const grtDocumentRenderSnapshots = pgTable(
  'grt_document_render_snapshots',
  {
    jobId: uuid('job_id')
      .primaryKey()
      .references(() => grtDocumentRenderJobs.id, { onDelete: 'restrict' }),
    tenantId: uuid('tenant_id').notNull(),
    projectId: uuid('project_id').notNull(),
    recordType: text('record_type').notNull(),
    recordId: uuid('record_id').notNull(),
    content: jsonb('content')
      .$type<{ theme: unknown; data: unknown; images?: Record<string, string> }>()
      .notNull(),
  },
  (table) => [
    foreignKey({
      name: 'grt_document_render_snapshots_project_fk',
      columns: [table.tenantId, table.projectId],
      foreignColumns: [projects.tenantId, projects.id],
    }).onDelete('restrict'),
    check(
      'grt_document_render_snapshots_record_type_format',
      sql`${table.recordType} ~ '^[a-z][a-z0-9_]{1,62}$'`,
    ),
    ...grtSatellitePolicies(table),
  ],
).enableRLS();
