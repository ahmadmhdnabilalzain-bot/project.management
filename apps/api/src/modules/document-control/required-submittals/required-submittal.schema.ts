/**
 * What a specification asks to be submitted, as a person accepted it
 * (docs/design/specified-against-submitted.md section 11.3). Class WSH: the project reads it,
 * consultants write it, and a row is withdrawn, never deleted.
 */
import { BOOK_SOURCES, REQUIRED_SUBMITTAL_KINDS, REQUIRED_SUBMITTAL_STATES } from '@pm/contracts';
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
import { inList, tenantIdColumn } from '../../../platform/database/schema/common.js';
import {
  currentPartyOrgId,
  currentProjectId,
} from '../../../platform/database/schema/current-scope.js';
import { currentTenantId } from '../../../platform/database/schema/current-tenant.js';
import { organisations } from '../../../platform/database/schema/organisations.js';
import { projects } from '../../../platform/database/schema/projects.js';
import { users } from '../../../platform/database/schema/users.js';
import { grtWritePolicies } from '../../../platform/grants/grt-table.js';
import { writesForAConsultant } from '../requirements/requirement.schema.js';
import { specSections } from '../spec-sections/spec-section.schema.js';

const restrictive = { as: 'restrictive', to: 'pm_app' } as const;

export const requiredSubmittals = pgTable(
  'required_submittals',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: tenantIdColumn(),
    projectId: uuid('project_id').notNull(),
    ownerOrgId: uuid('owner_org_id').notNull(),
    sectionNo: text('section_no').notNull(),
    specSectionId: uuid('spec_section_id'),
    clause: text('clause').notNull(),
    kind: text('kind', { enum: REQUIRED_SUBMITTAL_KINDS }).notNull(),
    titleEn: text('title_en').notNull(),
    titleAr: text('title_ar'),
    disciplineCode: text('discipline_code').notNull(),
    source: text('source', { enum: BOOK_SOURCES }).notNull(),
    sourceId: uuid('source_id').notNull(),
    sourceFileId: uuid('source_file_id').notNull(),
    pageNo: integer('page_no').notNull(),
    lineKey: text('line_key').notNull(),
    state: text('state', { enum: REQUIRED_SUBMITTAL_STATES }).notNull().default('accepted'),
    acceptedBy: uuid('accepted_by').notNull(),
    acceptedAt: timestamp('accepted_at', { withTimezone: true }).notNull().defaultNow(),
    withdrawnBy: uuid('withdrawn_by'),
    withdrawnAt: timestamp('withdrawn_at', { withTimezone: true }),
  },
  (table) => {
    const scope = sql`${table.tenantId} = ${currentTenantId} and ${table.projectId} = ${currentProjectId}`;
    return [
      uniqueIndex('required_submittals_line_uq')
        .on(table.tenantId, table.projectId, table.lineKey)
        .where(sql`${table.state} = 'accepted'`),
      foreignKey({
        name: 'required_submittals_project_fk',
        columns: [table.tenantId, table.projectId],
        foreignColumns: [projects.tenantId, projects.id],
      }).onDelete('restrict'),
      foreignKey({
        name: 'required_submittals_owner_org_fk',
        columns: [table.tenantId, table.ownerOrgId],
        foreignColumns: [organisations.tenantId, organisations.id],
      }).onDelete('restrict'),
      foreignKey({
        name: 'required_submittals_section_fk',
        columns: [table.tenantId, table.projectId, table.specSectionId],
        foreignColumns: [specSections.tenantId, specSections.projectId, specSections.id],
      }).onDelete('restrict'),
      foreignKey({
        name: 'required_submittals_accepted_by_fk',
        columns: [table.tenantId, table.acceptedBy],
        foreignColumns: [users.tenantId, users.id],
      }).onDelete('restrict'),
      foreignKey({
        name: 'required_submittals_withdrawn_by_fk',
        columns: [table.tenantId, table.withdrawnBy],
        foreignColumns: [users.tenantId, users.id],
      }).onDelete('restrict'),
      check('required_submittals_kind_valid', inList(table.kind, REQUIRED_SUBMITTAL_KINDS)),
      check('required_submittals_source_valid', inList(table.source, BOOK_SOURCES)),
      check('required_submittals_state_valid', inList(table.state, REQUIRED_SUBMITTAL_STATES)),
      check('required_submittals_line_key_format', sql`${table.lineKey} ~ '^[0-9a-f]{64}$'`),
      check('required_submittals_page_positive', sql`${table.pageNo} > 0`),
      check(
        'required_submittals_withdrawn_says_who',
        sql`(${table.state} = 'withdrawn') = (${table.withdrawnBy} is not null and ${table.withdrawnAt} is not null)`,
      ),
      pgPolicy('tenant_project_scope', {
        for: 'all',
        to: 'pm_app',
        using: scope,
        withCheck: scope,
      }),
      ...grtWritePolicies(),
      pgPolicy('consultant_insert', {
        ...restrictive,
        for: 'insert',
        withCheck: sql`${writesForAConsultant} and ${table.ownerOrgId} = ${currentPartyOrgId}`,
      }),
      pgPolicy('consultant_update', {
        ...restrictive,
        for: 'update',
        using: sql`true`,
        // The one change a row takes: its company withdraws it, and it stays withdrawn.
        withCheck: sql`${writesForAConsultant} and ${table.ownerOrgId} = ${currentPartyOrgId} and ${table.state} = 'withdrawn'`,
      }),
    ];
  },
).enableRLS();
