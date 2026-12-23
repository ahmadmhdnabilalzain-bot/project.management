import { sql } from 'drizzle-orm';
import {
  check,
  foreignKey,
  jsonb,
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
import type { CadReport } from '../cad/dxf-converter.js';

/**
 * The PDF made from a drawing file on a grant-protected record (class GRT, a satellite like
 * `grt_attachments`): one job per file, visible to whoever holds the parent record, changed only
 * by the company whose file it is. The migration adds the guard trigger.
 */
export const grtConversionJobs = pgTable(
  'grt_conversion_jobs',
  {
    ...leasedJobColumns(),
    tenantId: uuid('tenant_id').notNull(),
    projectId: uuid('project_id').notNull(),
    recordType: text('record_type').notNull(),
    recordId: uuid('record_id').notNull(),
    /** The uploaded drawing. It stays the record's file; the job never changes it. */
    attachmentId: uuid('attachment_id')
      .notNull()
      .references(() => grtAttachments.id, { onDelete: 'restrict' }),
    requestedOrgId: uuid('requested_org_id').notNull(),
    sourceSha256: text('source_sha256').notNull(),
    resultAttachmentId: uuid('result_attachment_id').references(() => grtAttachments.id, {
      onDelete: 'restrict',
    }),
    resultSha256: text('result_sha256'),
    /** The pages made, and everything that could not be drawn, by name. */
    report: jsonb('report').$type<CadReport>(),
    /** Who of the company compared the PDF with the drawing, and when. */
    confirmedBy: uuid('confirmed_by'),
    confirmedAt: timestamp('confirmed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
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
        name: 'grt_conversion_jobs_project_fk',
        columns: [table.tenantId, table.projectId],
        foreignColumns: [projects.tenantId, projects.id],
      }).onDelete('restrict'),
      uniqueIndex('grt_conversion_jobs_attachment_uq').on(table.attachmentId),
      check(
        'grt_conversion_jobs_status_valid',
        sql`${table.status} in ('queued', 'running', 'succeeded', 'failed')`,
      ),
      check(
        'grt_conversion_jobs_record_type_format',
        sql`${table.recordType} ~ '^[a-z][a-z0-9_]{1,62}$'`,
      ),
      check(
        'grt_conversion_jobs_source_sha256_format',
        sql`${table.sourceSha256} ~ '^[0-9a-f]{64}$'`,
      ),
      check(
        'grt_conversion_jobs_result_sha256_format',
        sql`${table.resultSha256} ~ '^[0-9a-f]{64}$'`,
      ),
      check(
        'grt_conversion_jobs_failure_code_format',
        sql`${table.failureCode} ~ '^[A-Z][A-Z0-9_]{2,63}$'`,
      ),
      check(
        'grt_conversion_jobs_confirmation_complete',
        sql`(${table.confirmedBy} is null) = (${table.confirmedAt} is null)`,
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
