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
  index,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core';
import { currentPartyOrgId } from '../../database/schema/current-scope.js';
import { currentTenantId } from '../../database/schema/current-tenant.js';
import { organisations } from '../../database/schema/organisations.js';
import { leasedJobColumns } from '../../events/consumers/leased-job-store.js';
import { APP_ROLE } from '../../grants/grant-roles.js';

/** Class PRV: only the company that holds the paper reads or writes a row. */
const ownerPolicies = (table: { tenantId: AnyPgColumn; ownerOrgId: AnyPgColumn }) => {
  const tenant = sql`${table.tenantId} = ${currentTenantId}`;
  const owner = sql`${table.ownerOrgId} = ${currentPartyOrgId}`;
  return [
    pgPolicy('tenant_isolation', {
      as: 'permissive',
      for: 'all',
      to: APP_ROLE,
      using: tenant,
      withCheck: tenant,
    }),
    pgPolicy('prv_owner_org', {
      as: 'restrictive',
      for: 'all',
      to: APP_ROLE,
      using: owner,
      withCheck: owner,
    }),
  ];
};

const RECORD_TYPES = sql.raw("'person_document', 'company_document'");

const paperColumns = () => ({
  tenantId: uuid('tenant_id').notNull(),
  ownerOrgId: uuid('owner_org_id').notNull(),
  recordType: text('record_type').$type<'person_document' | 'company_document'>().notNull(),
  recordId: uuid('record_id').notNull(),
});

/** One comparison of a paper with its files (design section 3.6). The newest one counts. */
export const prvDocumentCheckJobs = pgTable(
  'prv_document_check_jobs',
  {
    ...leasedJobColumns(),
    ...paperColumns(),
    /** The order of the checks of one paper; `created_at` alone can tie. */
    checkNo: integer('check_no').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: 'prv_document_check_jobs_owner_fk',
      columns: [table.tenantId, table.ownerOrgId],
      foreignColumns: [organisations.tenantId, organisations.id],
    }).onDelete('restrict'),
    uniqueIndex('prv_document_check_jobs_record_uq').on(
      table.tenantId,
      table.ownerOrgId,
      table.recordId,
      table.checkNo,
    ),
    check(
      'prv_document_check_jobs_status_valid',
      sql`${table.status} in ('queued', 'running', 'succeeded', 'failed')`,
    ),
    check(
      'prv_document_check_jobs_record_type_valid',
      sql`${table.recordType} in (${RECORD_TYPES})`,
    ),
    check(
      'prv_document_check_jobs_failure_code_format',
      sql`${table.failureCode} ~ '^[A-Z][A-Z0-9_]{2,63}$'`,
    ),
    ...ownerPolicies(table),
  ],
).enableRLS();

/**
 * What a check found: a field the files do not show, or that nothing could be read. Never a value
 * of the paper or of its files.
 */
export const documentCheckNotes = pgTable(
  'document_check_notes',
  {
    ...paperColumns(),
    jobId: uuid('job_id')
      .notNull()
      .references(() => prvDocumentCheckJobs.id, { onDelete: 'restrict' }),
    field: text('field').$type<'number' | 'issue_date' | 'expiry_date'>(),
    kind: text('kind').$type<'mismatch' | 'not_run'>().notNull(),
    checkedAt: timestamp('checked_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: 'document_check_notes_owner_fk',
      columns: [table.tenantId, table.ownerOrgId],
      foreignColumns: [organisations.tenantId, organisations.id],
    }).onDelete('restrict'),
    index('document_check_notes_job_idx').on(table.jobId),
    check('document_check_notes_record_type_valid', sql`${table.recordType} in (${RECORD_TYPES})`),
    check(
      'document_check_notes_kind_valid',
      sql`(${table.kind} = 'mismatch' and ${table.field} in ('number', 'issue_date', 'expiry_date'))
        or (${table.kind} = 'not_run' and ${table.field} is null)`,
    ),
    ...ownerPolicies(table),
  ],
).enableRLS();
