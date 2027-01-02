import { PRO_CASE_ACTIONS, PRO_CASE_STATUSES } from '@pm/contracts';
import { sql } from 'drizzle-orm';
import {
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
import { inList, tenantIdColumn } from '../../../platform/database/schema/common.js';
import { currentPartyOrgId } from '../../../platform/database/schema/current-scope.js';
import { currentTenantId } from '../../../platform/database/schema/current-tenant.js';
import { organisations } from '../../../platform/database/schema/organisations.js';
import { documentTypes } from '../staff-documents.schema.js';

/**
 * The PRO cases of a company (staff documents design section 2.7). Class PRV with no project line:
 * only the company that holds the papers reads its cases. A case is closed once, and a trigger of
 * the migration keeps it closed and holds every item to a paper of the case's own subject.
 */

const pmApp = pgRole('pm_app').existing();
const live = sql.raw(`status in ('open', 'in_progress', 'submitted_to_authority', 'blocked')`);

const ownerOnly = (table: {
  tenantId: Parameters<typeof inList>[0];
  ownerOrgId: Parameters<typeof inList>[0];
}) => [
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
];

export const proCases = pgTable(
  'pro_case',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: tenantIdColumn(),
    ownerOrgId: uuid('owner_org_id').notNull(),
    subjectKind: text('subject_kind').notNull(),
    personId: uuid('person_id'),
    /** The person's employer, or the company the papers are about. */
    companyOrgId: uuid('company_org_id').notNull(),
    requestedAction: text('requested_action').notNull(),
    status: text('status').notNull().default('open'),
    targetDate: date('target_date'),
    initiatedBy: uuid('initiated_by_user_id').notNull(),
    /** Null: any PRO of the company may take it. */
    assignedPro: uuid('assigned_pro_user_id'),
    closedAt: timestamp('closed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by').notNull(),
    rowVersion: integer('row_version').notNull().default(1),
  },
  (table) => [
    unique('pro_case_holder_key').on(table.tenantId, table.ownerOrgId, table.id),
    // One live case for one subject and one action: a second share joins it.
    uniqueIndex('pro_case_one_live_person')
      .on(table.tenantId, table.ownerOrgId, table.personId, table.requestedAction)
      .where(sql`${table.personId} is not null and ${live}`),
    uniqueIndex('pro_case_one_live_company')
      .on(table.tenantId, table.ownerOrgId, table.companyOrgId, table.requestedAction)
      .where(sql`${table.personId} is null and ${live}`),
    index('pro_case_target_idx').on(table.tenantId, table.ownerOrgId, table.targetDate, table.id),
    foreignKey({
      name: 'pro_case_owner_fk',
      columns: [table.tenantId, table.ownerOrgId],
      foreignColumns: [organisations.tenantId, organisations.id],
    }),
    foreignKey({
      name: 'pro_case_company_fk',
      columns: [table.tenantId, table.companyOrgId],
      foreignColumns: [organisations.tenantId, organisations.id],
    }),
    check(
      'pro_case_subject',
      sql`(${table.subjectKind} = 'person' and ${table.personId} is not null) or (${table.subjectKind} = 'company' and ${table.personId} is null)`,
    ),
    check('pro_case_action_valid', inList(table.requestedAction, PRO_CASE_ACTIONS)),
    check('pro_case_status_valid', inList(table.status, PRO_CASE_STATUSES)),
    check('pro_case_closed', sql`(${table.closedAt} is null) = (${live})`),
    check('pro_case_row_version_positive', sql`${table.rowVersion} >= 1`),
    ...ownerOnly(table),
  ],
).enableRLS();

/** The papers a case names. They are all the PRO may read, and only while the case is live. */
export const proCaseItems = pgTable(
  'pro_case_item',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: tenantIdColumn(),
    ownerOrgId: uuid('owner_org_id').notNull(),
    caseId: uuid('case_id').notNull(),
    personDocumentId: uuid('person_document_id'),
    companyDocumentId: uuid('company_document_id'),
    itemRole: text('item_role').notNull(),
    addedBy: uuid('added_by_user_id').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    /** Set when HR takes the paper off the case: the case no longer names it. */
    removedAt: timestamp('removed_at', { withTimezone: true }),
    removedBy: uuid('removed_by_user_id'),
  },
  (table) => [
    uniqueIndex('pro_case_item_once')
      .on(
        table.tenantId,
        table.ownerOrgId,
        table.caseId,
        sql`coalesce(${table.personDocumentId}, ${table.companyDocumentId})`,
      )
      .where(sql`${table.removedAt} is null`),
    check(
      'pro_case_item_removal_whole',
      sql`(${table.removedAt} is null) = (${table.removedBy} is null)`,
    ),
    foreignKey({
      name: 'pro_case_item_case_fk',
      columns: [table.tenantId, table.ownerOrgId, table.caseId],
      foreignColumns: [proCases.tenantId, proCases.ownerOrgId, proCases.id],
    }),
    check(
      'pro_case_item_one_paper',
      sql`num_nonnulls(${table.personDocumentId}, ${table.companyDocumentId}) = 1`,
    ),
    check('pro_case_item_role_valid', sql`${table.itemRole} in ('subject', 'renewal')`),
    ...ownerOnly(table),
  ],
).enableRLS();

/** The timeline of a case. Append-only. */
export const proCaseEvents = pgTable(
  'pro_case_event',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: tenantIdColumn(),
    ownerOrgId: uuid('owner_org_id').notNull(),
    caseId: uuid('case_id').notNull(),
    kind: text('kind').notNull(),
    actorUserId: uuid('actor_user_id').notNull(),
    toStatus: text('to_status'),
    note: text('note'),
    /** The type of the paper a line is about, where it is about one: a name, never the paper. */
    documentTypeId: uuid('document_type_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('pro_case_event_case_idx').on(
      table.tenantId,
      table.ownerOrgId,
      table.caseId,
      table.createdAt,
    ),
    foreignKey({
      name: 'pro_case_event_case_fk',
      columns: [table.tenantId, table.ownerOrgId, table.caseId],
      foreignColumns: [proCases.tenantId, proCases.ownerOrgId, proCases.id],
    }),
    foreignKey({
      name: 'pro_case_event_type_fk',
      columns: [table.tenantId, table.documentTypeId],
      foreignColumns: [documentTypes.tenantId, documentTypes.id],
    }),
    check(
      'pro_case_event_note_length',
      sql`${table.note} is null or char_length(${table.note}) <= 1000`,
    ),
    ...ownerOnly(table),
  ],
).enableRLS();
