import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  date,
  foreignKey,
  index,
  integer,
  pgPolicy,
  pgRole,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { actorColumns, inList, tenantIdColumn } from '../../platform/database/schema/common.js';
import { currentPartyOrgId } from '../../platform/database/schema/current-scope.js';
import { currentTenantId } from '../../platform/database/schema/current-tenant.js';
import { organisations } from '../../platform/database/schema/organisations.js';
import { projects } from '../../platform/database/schema/projects.js';
import { documentTypes } from './staff-documents.schema.js';
import { COMPANY_EXPIRY_SOURCES, DOCUMENT_STATES } from './vocabulary.js';

/**
 * A company's own documents (design `docs/design/staff-and-company-documents.md` sections 2.4 and
 * 3.5). Class PRV with no project line: only the organisation that holds the row reads it. That is
 * the company itself, or the main contractor for a record-only company. Triggers in the migration
 * hold the life cycle, the renewal rule and who may hold whose documents.
 */

const pmApp = pgRole('pm_app').existing();

export const companyDocuments = pgTable(
  'company_document',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: tenantIdColumn(),
    /** The organisation that holds the record. */
    ownerOrgId: uuid('owner_org_id').notNull(),
    /** The company the document is about. */
    companyOrgId: uuid('company_org_id').notNull(),
    documentTypeId: uuid('document_type_id').notNull(),
    /** For a project-specific document. A plain column, never a policy input. */
    scopeProjectId: uuid('scope_project_id'),
    state: text('state').notNull().default('draft'),
    /** The document this one renews. */
    supersedesId: uuid('supersedes_id'),
    /** Licence or policy number. */
    referenceNo: text('reference_no'),
    issuer: text('issuer'),
    issueDate: date('issue_date'),
    expiryDate: date('expiry_date'),
    /** Copied from the type. `organisation_licence`: the company's record owns the date. */
    expirySource: text('expiry_source').notNull(),
    submittedBy: uuid('submitted_by_user_id'),
    /** Written by the database when the document is submitted. */
    submittedAt: timestamp('submitted_at', { withTimezone: true }),
    /** Demo marker (design section 2.1). */
    isSynthetic: boolean('is_synthetic').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    ...actorColumns(),
    rowVersion: integer('row_version').notNull().default(1),
    /** Set only for a draft that was never submitted. */
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (table) => [
    // A renewal proves through this key that it has the holder, company and type of its source.
    unique('company_document_renewal_key').on(
      table.tenantId,
      table.ownerOrgId,
      table.companyOrgId,
      table.documentTypeId,
      table.id,
    ),
    uniqueIndex('company_document_one_renewal')
      .on(table.tenantId, table.ownerOrgId, table.supersedesId)
      .where(sql`${table.supersedesId} is not null and ${table.deletedAt} is null`),
    index('company_document_company_idx').on(
      table.tenantId,
      table.ownerOrgId,
      table.companyOrgId,
      table.id,
    ),
    foreignKey({
      name: 'company_document_owner_fk',
      columns: [table.tenantId, table.ownerOrgId],
      foreignColumns: [organisations.tenantId, organisations.id],
    }),
    foreignKey({
      name: 'company_document_company_fk',
      columns: [table.tenantId, table.companyOrgId],
      foreignColumns: [organisations.tenantId, organisations.id],
    }),
    foreignKey({
      name: 'company_document_type_fk',
      columns: [table.tenantId, table.documentTypeId],
      foreignColumns: [documentTypes.tenantId, documentTypes.id],
    }),
    foreignKey({
      name: 'company_document_project_fk',
      columns: [table.tenantId, table.scopeProjectId],
      foreignColumns: [projects.tenantId, projects.id],
    }),
    foreignKey({
      name: 'company_document_supersedes_fk',
      columns: [
        table.tenantId,
        table.ownerOrgId,
        table.companyOrgId,
        table.documentTypeId,
        table.supersedesId,
      ],
      foreignColumns: [
        table.tenantId,
        table.ownerOrgId,
        table.companyOrgId,
        table.documentTypeId,
        table.id,
      ],
    }),
    check('company_document_state_valid', inList(table.state, DOCUMENT_STATES)),
    check(
      'company_document_expiry_source_valid',
      inList(table.expirySource, COMPANY_EXPIRY_SOURCES),
    ),
    check(
      'company_document_licence_has_no_date',
      sql`${table.expirySource} <> 'organisation_licence' or ${table.expiryDate} is null`,
    ),
    check(
      'company_document_dates_ordered',
      sql`${table.expiryDate} is null or ${table.issueDate} is null or ${table.expiryDate} >= ${table.issueDate}`,
    ),
    check(
      'company_document_submitted_has_submitter',
      sql`${table.state} = 'draft' or (${table.submittedBy} is not null and ${table.submittedAt} is not null)`,
    ),
    check(
      'company_document_only_drafts_removed',
      sql`${table.deletedAt} is null or ${table.state} = 'draft'`,
    ),
    check(
      'company_document_text_length',
      sql`(${table.referenceNo} is null or char_length(${table.referenceNo}) between 1 and 100) and (${table.issuer} is null or char_length(${table.issuer}) between 1 and 120)`,
    ),
    check('company_document_row_version_positive', sql`${table.rowVersion} >= 1`),
    pgPolicy('tenant_isolation', {
      for: 'all',
      to: pmApp,
      using: sql`${table.tenantId} = ${currentTenantId}`,
      withCheck: sql`${table.tenantId} = ${currentTenantId}`,
    }),
    pgPolicy('prv_owner_org', {
      as: 'restrictive',
      for: 'all',
      to: pmApp,
      using: sql`${table.ownerOrgId} = ${currentPartyOrgId}`,
      withCheck: sql`${table.ownerOrgId} = ${currentPartyOrgId}`,
    }),
  ],
).enableRLS();
