/**
 * The authority register's own tables (authority design §2.4), class WSH: the file that answers a
 * requirement, and what the host said about the project that the rules read.
 */
import { sql } from 'drizzle-orm';
import {
  check,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  pgPolicy,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { currentProjectId } from '../../../platform/database/schema/current-scope.js';
import { currentTenantId } from '../../../platform/database/schema/current-tenant.js';
import { attachments } from '../../../platform/database/schema/attachments.js';
import { inList } from '../../../platform/database/schema/common.js';
import { organisations } from '../../../platform/database/schema/organisations.js';
import { projects } from '../../../platform/database/schema/projects.js';
import { tenants } from '../../../platform/database/schema/tenants.js';
import { authorityRequirements } from '../authority-requirements.schema.js';

export const DOCUMENT_STATUSES = ['current', 'superseded'] as const;
export const JURISDICTION_LEVELS = ['emirate', 'free_zone'] as const;

const projectScope = (table: {
  readonly tenantId: Parameters<typeof inList>[0];
  readonly projectId: Parameters<typeof inList>[0];
}) =>
  pgPolicy('tenant_project_scope', {
    for: 'all',
    to: 'pm_app',
    using: sql`${table.tenantId} = ${currentTenantId} and ${table.projectId} = ${currentProjectId}`,
    withCheck: sql`${table.tenantId} = ${currentTenantId} and ${table.projectId} = ${currentProjectId}`,
  });

/** One upload. Never edited or deleted: a correction is a new row that supersedes it. */
export const authorityDocuments = pgTable(
  'authority_documents',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    projectId: uuid('project_id').notNull(),
    requirementId: uuid('requirement_id').notNull(),
    authorityKey: text('authority_key').notNull(),
    referenceNo: text('reference_no').notNull(),
    issueDate: date('issue_date', { mode: 'string' }).notNull(),
    expiryDate: date('expiry_date', { mode: 'string' }),
    noExpiryReason: text('no_expiry_reason'),
    uploadedByOrgId: uuid('uploaded_by_org_id').notNull(),
    uploadedByUserId: uuid('uploaded_by_user_id').notNull(),
    attachmentId: uuid('attachment_id').notNull(),
    status: text('status').notNull().default('current'),
    supersedesDocumentId: uuid('supersedes_document_id'),
    /** Acceptance belongs to the upload, so a newer file is never accepted by an older click. */
    acceptedAt: timestamp('accepted_at', { withTimezone: true }),
    acceptedBy: uuid('accepted_by'),
    /** Why this filing corrects an earlier one; asked when it repeats a reference. */
    correctionReason: text('correction_reason'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: 'authority_documents_requirement_fk',
      columns: [table.tenantId, table.projectId, table.requirementId],
      foreignColumns: [
        authorityRequirements.tenantId,
        authorityRequirements.projectId,
        authorityRequirements.id,
      ],
    }).onDelete('restrict'),
    foreignKey({
      name: 'authority_documents_uploader_org_fk',
      columns: [table.tenantId, table.uploadedByOrgId],
      foreignColumns: [organisations.tenantId, organisations.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'authority_documents_attachment_fk',
      columns: [table.attachmentId],
      foreignColumns: [attachments.id],
    }).onDelete('restrict'),
    // Among the newest filing of each item; the command also keeps those still in force.
    uniqueIndex('authority_documents_reference_uq')
      .on(table.tenantId, table.projectId, table.authorityKey, table.referenceNo)
      .where(sql`${table.status} = 'current'`),
    check(
      'authority_documents_two_people',
      sql`${table.acceptedBy} is null or ${table.acceptedBy} <> ${table.uploadedByUserId}`,
    ),
    check(
      'authority_documents_correction_named',
      sql`${table.correctionReason} is null or ${table.supersedesDocumentId} is not null`,
    ),
    uniqueIndex('authority_documents_current_uq')
      .on(table.tenantId, table.projectId, table.requirementId)
      .where(sql`${table.status} = 'current'`),
    index('authority_documents_requirement_idx').on(
      table.tenantId,
      table.projectId,
      table.requirementId,
    ),
    index('authority_documents_uploader_org_idx').on(table.tenantId, table.uploadedByOrgId),
    index('authority_documents_attachment_idx').on(table.attachmentId),
    check('authority_documents_status_valid', inList(table.status, DOCUMENT_STATUSES)),
    check('authority_documents_reference_present', sql`length(btrim(${table.referenceNo})) > 0`),
    check(
      'authority_documents_expiry_after_issue',
      sql`${table.expiryDate} is null or ${table.expiryDate} >= ${table.issueDate}`,
    ),
    check(
      'authority_documents_no_expiry_exclusive',
      sql`${table.expiryDate} is null or ${table.noExpiryReason} is null`,
    ),
    projectScope(table),
  ],
).enableRLS();

/** What the host said about the project: its jurisdiction and the attributes the rules ask about. */
export const authorityProjectProfiles = pgTable(
  'authority_project_profiles',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    projectId: uuid('project_id').notNull(),
    jurisdictionLevel: text('jurisdiction_level').notNull(),
    emirate: text('emirate').notNull(),
    freeZone: text('free_zone'),
    attributes: jsonb('attributes').$type<Record<string, unknown>>().notNull(),
    /** How long before the end of a visit's period its notice goes out (L-061). */
    visitNoticeDays: integer('visit_notice_days').notNull().default(3),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by').notNull(),
    rowVersion: integer('row_version').notNull().default(1),
  },
  (table) => [
    foreignKey({
      name: 'authority_project_profiles_project_fk',
      columns: [table.tenantId, table.projectId],
      foreignColumns: [projects.tenantId, projects.id],
    }).onDelete('restrict'),
    unique('authority_project_profiles_project_uq').on(table.tenantId, table.projectId),
    check(
      'authority_project_profiles_level_valid',
      inList(table.jurisdictionLevel, JURISDICTION_LEVELS),
    ),
    check(
      'authority_project_profiles_notice_days_valid',
      sql`${table.visitNoticeDays} between 1 and 30`,
    ),
    check(
      'authority_project_profiles_zone_matches_level',
      sql`(${table.jurisdictionLevel} = 'free_zone') = (${table.freeZone} is not null)`,
    ),
    projectScope(table),
  ],
).enableRLS();

export type AuthorityDocumentRow = typeof authorityDocuments.$inferSelect;
export type AuthorityProjectProfileRow = typeof authorityProjectProfiles.$inferSelect;
