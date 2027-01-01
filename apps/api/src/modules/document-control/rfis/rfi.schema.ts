import { RFI_ENTRY_KINDS, RFI_STATES } from '@pm/contracts';
import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  date,
  foreignKey,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { actorForeignKeys } from '../../../platform/database/schema/actor-keys.js';
import { actorColumns, inList, tenantIdColumn } from '../../../platform/database/schema/common.js';
import { organisations } from '../../../platform/database/schema/organisations.js';
import { locationNodes } from '../../../platform/database/schema/project-structure.js';
import { projects } from '../../../platform/database/schema/projects.js';
import { tenants } from '../../../platform/database/schema/tenants.js';
import { users } from '../../../platform/database/schema/users.js';
import {
  grtChildPolicies,
  grtCopyReadsOnlyPolicies,
  grtPolicies,
} from '../../../platform/grants/grt-table.js';

/**
 * Requests for information (design 02 §2.6), class GRT: the company that asks holds the record from
 * the start, the company asked from the moment it is sent, and nobody else at all. No money column,
 * ever.
 */
export const RFI_RECORD_TYPE = 'rfi';
/** The files of one answer: their own record, so they are private until it is sent. */
export const RFI_ANSWER_RECORD_TYPE = 'rfi_answer';

export const rfis = pgTable(
  'rfis',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: tenantIdColumn(),
    projectId: uuid('project_id').notNull(),
    /** The company that asks. A record-only subcontractor is named, never the owner (L-061). */
    ownerOrgId: uuid('owner_org_id').notNull(),
    rowVersion: integer('row_version').notNull().default(1),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    ...actorColumns(),
    /** From `NumberingService` when it is sent; null on a draft and never changed after. */
    ref: text('ref'),
    subject: text('subject').notNull(),
    question: text('question').notNull(),
    lang: text('lang').notNull(),
    disciplineCode: text('discipline_code').notNull(),
    /** Where the question arises, in words, and on which drawing or specification section. */
    place: text('place'),
    drawingRef: text('drawing_ref'),
    specSection: text('spec_section'),
    locationNodeId: uuid('location_node_id'),
    addressedOrgId: uuid('addressed_org_id').notNull(),
    subcontractorOrgId: uuid('subcontractor_org_id'),
    state: text('state').notNull().default('draft'),
    answerDays: integer('answer_days').notNull(),
    sentAt: timestamp('sent_at', { withTimezone: true }),
    /** A day in the UAE. It moves only by the days a clarification stopped the clock. */
    dueOn: date('due_on'),
    clarificationAskedAt: timestamp('clarification_asked_at', { withTimezone: true }),
    pausedDays: integer('paused_days').notNull().default(0),
    criticalPath: boolean('critical_path').notNull().default(false),
    blockedDescription: text('blocked_description'),
    blockedFrom: date('blocked_from'),
    costImpact: boolean('cost_impact'),
    timeImpact: boolean('time_impact'),
    answeredAt: timestamp('answered_at', { withTimezone: true }),
    closedAt: timestamp('closed_at', { withTimezone: true }),
    voidReason: text('void_reason'),
  },
  (table) => [
    foreignKey({
      name: 'rfis_project_fk',
      columns: [table.tenantId, table.projectId],
      foreignColumns: [projects.tenantId, projects.id],
    }),
    foreignKey({
      name: 'rfis_owner_org_fk',
      columns: [table.tenantId, table.ownerOrgId],
      foreignColumns: [organisations.tenantId, organisations.id],
    }),
    foreignKey({
      name: 'rfis_addressed_org_fk',
      columns: [table.tenantId, table.addressedOrgId],
      foreignColumns: [organisations.tenantId, organisations.id],
    }),
    foreignKey({
      name: 'rfis_subcontractor_fk',
      columns: [table.tenantId, table.subcontractorOrgId],
      foreignColumns: [organisations.tenantId, organisations.id],
    }),
    foreignKey({
      name: 'rfis_location_fk',
      columns: [table.tenantId, table.projectId, table.locationNodeId],
      foreignColumns: [locationNodes.tenantId, locationNodes.projectId, locationNodes.id],
    }),
    ...actorForeignKeys(table, 'rfis'),
    unique('rfis_tenant_project_id_uq').on(table.tenantId, table.projectId, table.id),
    uniqueIndex('rfis_ref_uq')
      .on(table.tenantId, table.projectId, table.ref)
      .where(sql`${table.ref} is not null`),
    index('rfis_log_idx').on(table.tenantId, table.projectId, table.createdAt, table.id),
    check('rfis_row_version_positive', sql`${table.rowVersion} >= 1`),
    check('rfis_state_valid', inList(table.state, RFI_STATES)),
    check('rfis_lang_valid', sql`${table.lang} in ('en', 'ar')`),
    check('rfis_discipline_code_valid', sql`${table.disciplineCode} ~ '^[A-Z0-9]{1,10}$'`),
    check('rfis_answer_days_valid', sql`${table.answerDays} >= 1`),
    check('rfis_paused_days_valid', sql`${table.pausedDays} >= 0`),
    check('rfis_other_company', sql`${table.addressedOrgId} <> ${table.ownerOrgId}`),
    check(
      'rfis_sent_complete',
      sql`(${table.state} = 'draft') = (${table.sentAt} is null)
        and (${table.sentAt} is null) = (${table.ref} is null)
        and (${table.sentAt} is null) = (${table.dueOn} is null)`,
    ),
    // R-30: work that is blocked says what is blocked and from when.
    check(
      'rfis_critical_path_complete',
      sql`not ${table.criticalPath}
        or (${table.blockedDescription} is not null and ${table.blockedFrom} is not null)`,
    ),
    ...grtPolicies(table, RFI_RECORD_TYPE),
    ...grtCopyReadsOnlyPolicies(table, { type: RFI_RECORD_TYPE, id: table.id }),
  ],
).enableRLS();

/** What was asked back, replied and answered: parts of the request, never changed. */
export const rfiEntries = pgTable(
  'rfi_entries',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    projectId: uuid('project_id').notNull(),
    rfiId: uuid('rfi_id').notNull(),
    kind: text('kind').notNull(),
    body: text('body').notNull(),
    /** What an answer said; the record shows the latest, the entry keeps each. */
    costImpact: boolean('cost_impact'),
    timeImpact: boolean('time_impact'),
    lang: text('lang').notNull(),
    orgId: uuid('org_id').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by').notNull(),
  },
  (table) => [
    index('rfi_entries_rfi_idx').on(table.tenantId, table.rfiId, table.createdAt),
    foreignKey({
      name: 'rfi_entries_rfi_fk',
      columns: [table.tenantId, table.projectId, table.rfiId],
      foreignColumns: [rfis.tenantId, rfis.projectId, rfis.id],
    }),
    foreignKey({
      name: 'rfi_entries_org_fk',
      columns: [table.tenantId, table.orgId],
      foreignColumns: [organisations.tenantId, organisations.id],
    }),
    foreignKey({
      name: 'rfi_entries_created_by_fk',
      columns: [table.tenantId, table.createdBy],
      foreignColumns: [users.tenantId, users.id],
    }),
    check('rfi_entries_kind_valid', inList(table.kind, RFI_ENTRY_KINDS)),
    check(
      'rfi_entries_impact_of_an_answer',
      sql`${table.kind} = 'answer' or (${table.costImpact} is null and ${table.timeImpact} is null)`,
    ),
    check('rfi_entries_lang_valid', sql`${table.lang} in ('en', 'ar')`),
    ...grtChildPolicies({ ...table, parentId: table.rfiId }, RFI_RECORD_TYPE),
    ...grtCopyReadsOnlyPolicies(table, { type: RFI_RECORD_TYPE, id: table.rfiId }),
  ],
).enableRLS();

/** The place the files of one answer hang on. The answer's entry takes its id. */
export const rfiAnswers = pgTable(
  'rfi_answers',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: tenantIdColumn(),
    projectId: uuid('project_id').notNull(),
    rfiId: uuid('rfi_id').notNull(),
    /** The company asked, which prepares the answer. */
    ownerOrgId: uuid('owner_org_id').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by').notNull(),
  },
  (table) => [
    foreignKey({
      name: 'rfi_answers_rfi_fk',
      columns: [table.tenantId, table.projectId, table.rfiId],
      foreignColumns: [rfis.tenantId, rfis.projectId, rfis.id],
    }),
    foreignKey({
      name: 'rfi_answers_owner_org_fk',
      columns: [table.tenantId, table.ownerOrgId],
      foreignColumns: [organisations.tenantId, organisations.id],
    }),
    foreignKey({
      name: 'rfi_answers_created_by_fk',
      columns: [table.tenantId, table.createdBy],
      foreignColumns: [users.tenantId, users.id],
    }),
    index('rfi_answers_rfi_idx').on(table.tenantId, table.rfiId),
    ...grtPolicies(table, RFI_ANSWER_RECORD_TYPE),
    ...grtCopyReadsOnlyPolicies(table, { type: RFI_ANSWER_RECORD_TYPE, id: table.id }),
  ],
).enableRLS();
