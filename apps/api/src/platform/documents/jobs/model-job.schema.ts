import type { ModelManifest } from '@pm/contracts';
import { sql } from 'drizzle-orm';
import {
  check,
  foreignKey,
  integer,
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
import { grtDefinerPolicy, grtWritePolicies } from '../../grants/grt-table.js';

/**
 * The 3D model made from an IFC file on a grant-protected record (class GRT, a satellite like
 * `grt_conversion_jobs`): one job per file, visible to whoever holds the parent record, changed
 * only by the company whose file it is. The parts are objects in storage that only this row
 * names. The migration adds the guard trigger.
 */
export const grtModelJobs = pgTable(
  'grt_model_jobs',
  {
    ...leasedJobColumns(),
    tenantId: uuid('tenant_id').notNull(),
    projectId: uuid('project_id').notNull(),
    recordType: text('record_type').notNull(),
    recordId: uuid('record_id').notNull(),
    /** The uploaded model. It stays the record's file; the job never changes it. */
    attachmentId: uuid('attachment_id')
      .notNull()
      .references(() => grtAttachments.id, { onDelete: 'restrict' }),
    requestedOrgId: uuid('requested_org_id').notNull(),
    sourceSha256: text('source_sha256').notNull(),
    manifest: jsonb('manifest').$type<ModelManifest>(),
    /** One storage key for each part of the manifest, in its order. */
    partKeys: jsonb('part_keys').$type<readonly string[]>(),
    /** The first conversion and every time the company whose file it is asked again. */
    requests: integer('requests').notNull().default(1),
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
        name: 'grt_model_jobs_project_fk',
        columns: [table.tenantId, table.projectId],
        foreignColumns: [projects.tenantId, projects.id],
      }).onDelete('restrict'),
      uniqueIndex('grt_model_jobs_attachment_uq').on(table.attachmentId),
      check(
        'grt_model_jobs_status_valid',
        sql`${table.status} in ('queued', 'running', 'succeeded', 'failed')`,
      ),
      check(
        'grt_model_jobs_record_type_format',
        sql`${table.recordType} ~ '^[a-z][a-z0-9_]{1,62}$'`,
      ),
      check('grt_model_jobs_source_sha256_format', sql`${table.sourceSha256} ~ '^[0-9a-f]{64}$'`),
      check(
        'grt_model_jobs_failure_code_format',
        sql`${table.failureCode} ~ '^[A-Z][A-Z0-9_]{2,63}$'`,
      ),
      check(
        'grt_model_jobs_result_complete',
        sql`(${table.manifest} is null) = (${table.partKeys} is null)`,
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
      // The orphan sweep's lookup: which parts are in use.
      grtDefinerPolicy(table),
    ];
  },
).enableRLS();
