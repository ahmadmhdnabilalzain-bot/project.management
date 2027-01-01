import type { ExportDatasetId, ExportFormat, ExportLocale } from '@pm/contracts';
import { sql } from 'drizzle-orm';
import {
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  pgPolicy,
  pgTable,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import {
  currentPartyOrgId,
  currentProjectId,
} from '../../platform/database/schema/current-scope.js';
import { currentTenantId } from '../../platform/database/schema/current-tenant.js';
import { projects } from '../../platform/database/schema/projects.js';
import { users } from '../../platform/database/schema/users.js';
import { leasedJobColumns } from '../../platform/events/consumers/leased-job-store.js';
import { APP_ROLE, GRT_POLICY_NAMES } from '../../platform/grants/grant-roles.js';

const instant = (name: string) => timestamp(name, { withTimezone: true });

/**
 * One export a person asked for (class PRV: only their company's rows exist for a transaction of
 * their company; that it is also their own is the service's check, ADR-0017 D6).
 */
export const documentExportJobs = pgTable(
  'document_export_jobs',
  {
    ...leasedJobColumns(),
    tenantId: uuid('tenant_id').notNull(),
    projectId: uuid('project_id').notNull(),
    ownerOrgId: uuid('owner_org_id').notNull(),
    requestedBy: uuid('requested_by').notNull(),
    dataset: text('dataset').$type<ExportDatasetId>().notNull(),
    format: text('format').$type<ExportFormat>().notNull(),
    locale: text('locale').$type<ExportLocale>().notNull(),
    filters: jsonb('filters').$type<Record<string, string>>().notNull(),
    /**
     * The file in object storage. Its name has not the shape of an upload, so the cleanup of
     * orphaned uploads leaves it alone.
     */
    objectKey: text('object_key'),
    sha256: text('sha256'),
    sizeBytes: integer('size_bytes'),
    rowCount: integer('row_count'),
    /** The roles and limits the file was made with (`export-rights.ts`). */
    rightsSha256: text('rights_sha256'),
    createdAt: instant('created_at').notNull().defaultNow(),
    expiresAt: instant('expires_at'),
  },
  (table) => {
    const scope = sql`${table.tenantId} = ${currentTenantId} and ${table.projectId} = ${currentProjectId}`;
    const own = sql`${table.ownerOrgId} = ${currentPartyOrgId}`;
    const company = [table.tenantId, table.projectId, table.ownerOrgId] as const;
    return [
      // The limits and the cleanup read a company's rows of one project (`export.limits.ts`).
      index('document_export_jobs_asked_idx').on(...company, table.requestedBy, table.createdAt),
      index('document_export_jobs_waiting_idx')
        .on(...company, table.createdAt)
        .where(sql`${table.status} in ('queued', 'running')`),
      index('document_export_jobs_file_idx')
        .on(...company, table.expiresAt)
        .where(sql`${table.objectKey} is not null`),
      foreignKey({
        name: 'document_export_jobs_project_fk',
        columns: [table.tenantId, table.projectId],
        foreignColumns: [projects.tenantId, projects.id],
      }).onDelete('restrict'),
      foreignKey({
        name: 'document_export_jobs_requested_by_fk',
        columns: [table.tenantId, table.requestedBy],
        foreignColumns: [users.tenantId, users.id],
      }).onDelete('restrict'),
      check(
        'document_export_jobs_status_valid',
        sql`${table.status} in ('queued', 'running', 'succeeded', 'failed')`,
      ),
      check('document_export_jobs_format_valid', sql`${table.format} in ('xlsx', 'pdf')`),
      check('document_export_jobs_locale_valid', sql`${table.locale} in ('en', 'ar')`),
      check('document_export_jobs_dataset_format', sql`${table.dataset} ~ '^[a-z][a-z-]{1,62}$'`),
      check('document_export_jobs_sha256_format', sql`${table.sha256} ~ '^[0-9a-f]{64}$'`),
      check(
        'document_export_jobs_rights_sha256_format',
        sql`${table.rightsSha256} ~ '^[0-9a-f]{64}$'`,
      ),
      check(
        'document_export_jobs_failure_code_format',
        sql`${table.failureCode} ~ '^[A-Z][A-Z0-9_]{2,63}$'`,
      ),
      pgPolicy(GRT_POLICY_NAMES.scope, {
        as: 'permissive',
        for: 'all',
        to: APP_ROLE,
        using: scope,
        withCheck: scope,
      }),
      pgPolicy('prv_owner_org', {
        as: 'restrictive',
        for: 'all',
        to: APP_ROLE,
        using: own,
        withCheck: own,
      }),
    ];
  },
).enableRLS();
