import { CORRESPONDENCE_KINDS, CORRESPONDENCE_STATES, INSTRUCTION_KINDS } from '@pm/contracts';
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
import { users } from '../../../platform/database/schema/users.js';
import { grtCopyReadsOnlyPolicies, grtPolicies } from '../../../platform/grants/grt-table.js';

/**
 * Instructions, letters and memos (`docs/design/correspondence.md`), class GRT: the writer holds the
 * record from the start, the recipient from the moment it is sent, and the companies it is copied
 * to read it. No money column, ever.
 */
export const CORRESPONDENCE_RECORD_TYPE = 'correspondence';

export const correspondence = pgTable(
  'correspondence',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: tenantIdColumn(),
    projectId: uuid('project_id').notNull(),
    /** The company that writes. */
    ownerOrgId: uuid('owner_org_id').notNull(),
    rowVersion: integer('row_version').notNull().default(1),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    ...actorColumns(),
    kind: text('kind').notNull(),
    /** From `NumberingService` when it is sent; null on a draft and never changed after. */
    ref: text('ref'),
    subject: text('subject').notNull(),
    body: text('body').notNull(),
    lang: text('lang').notNull(),
    disciplineCode: text('discipline_code'),
    locationNodeId: uuid('location_node_id'),
    addressedOrgId: uuid('addressed_org_id').notNull(),
    copyOrgIds: uuid('copy_org_ids')
      .array()
      .notNull()
      .default(sql`'{}'::uuid[]`),
    /** The record this one answers or follows. */
    repliesToId: uuid('replies_to_id'),
    yourReference: text('your_reference'),
    replyBy: date('reply_by'),
    contractualNotice: boolean('contractual_notice').notNull().default(false),
    noticeClause: text('notice_clause'),
    state: text('state').notNull().default('draft'),
    sentAt: timestamp('sent_at', { withTimezone: true }),
    /** A day in the UAE. */
    acknowledgeBy: date('acknowledge_by'),
    firstViewedAt: timestamp('first_viewed_at', { withTimezone: true }),
    acknowledgedAt: timestamp('acknowledged_at', { withTimezone: true }),
    acknowledgedBy: uuid('acknowledged_by'),
    costEffect: boolean('cost_effect'),
    timeEffect: boolean('time_effect'),
    closedAt: timestamp('closed_at', { withTimezone: true }),
    voidReason: text('void_reason'),
  },
  (table) => [
    foreignKey({
      name: 'correspondence_project_fk',
      columns: [table.tenantId, table.projectId],
      foreignColumns: [projects.tenantId, projects.id],
    }),
    foreignKey({
      name: 'correspondence_owner_org_fk',
      columns: [table.tenantId, table.ownerOrgId],
      foreignColumns: [organisations.tenantId, organisations.id],
    }),
    foreignKey({
      name: 'correspondence_addressed_org_fk',
      columns: [table.tenantId, table.addressedOrgId],
      foreignColumns: [organisations.tenantId, organisations.id],
    }),
    foreignKey({
      name: 'correspondence_location_fk',
      columns: [table.tenantId, table.projectId, table.locationNodeId],
      foreignColumns: [locationNodes.tenantId, locationNodes.projectId, locationNodes.id],
    }),
    foreignKey({
      name: 'correspondence_replies_to_fk',
      columns: [table.tenantId, table.projectId, table.repliesToId],
      foreignColumns: [table.tenantId, table.projectId, table.id],
    }),
    foreignKey({
      name: 'correspondence_acknowledged_by_fk',
      columns: [table.tenantId, table.acknowledgedBy],
      foreignColumns: [users.tenantId, users.id],
    }),
    ...actorForeignKeys(table, 'correspondence'),
    unique('correspondence_tenant_project_id_uq').on(table.tenantId, table.projectId, table.id),
    uniqueIndex('correspondence_ref_uq')
      .on(table.tenantId, table.projectId, table.ref)
      .where(sql`${table.ref} is not null`),
    index('correspondence_log_idx').on(table.tenantId, table.projectId, table.createdAt, table.id),
    index('correspondence_thread_idx')
      .on(table.tenantId, table.projectId, table.repliesToId)
      .where(sql`${table.repliesToId} is not null`),
    check('correspondence_row_version_positive', sql`${table.rowVersion} >= 1`),
    check('correspondence_kind_valid', inList(table.kind, CORRESPONDENCE_KINDS)),
    check('correspondence_state_valid', inList(table.state, CORRESPONDENCE_STATES)),
    check('correspondence_lang_valid', sql`${table.lang} in ('en', 'ar')`),
    check(
      'correspondence_discipline_code_valid',
      sql`${table.disciplineCode} ~ '^[A-Z0-9]{1,10}$'`,
    ),
    check('correspondence_other_company', sql`${table.addressedOrgId} <> ${table.ownerOrgId}`),
    check(
      'correspondence_instruction_has_discipline',
      sql`not (${inList(table.kind, INSTRUCTION_KINDS)}) or ${table.disciplineCode} is not null`,
    ),
    check(
      'correspondence_sent_complete',
      sql`(${table.state} = 'draft') = (${table.sentAt} is null)
        and (${table.sentAt} is null) = (${table.ref} is null)
        and (${table.sentAt} is null) = (${table.acknowledgeBy} is null)`,
    ),
    check(
      'correspondence_acknowledged_complete',
      sql`(${table.acknowledgedAt} is null) = (${table.acknowledgedBy} is null)
        and (${table.state} not in ('acknowledged', 'replied', 'closed')
          or ${table.acknowledgedAt} is not null)`,
    ),
    check(
      'correspondence_effect_complete',
      sql`(${table.costEffect} is null) = (${table.timeEffect} is null)
        and (${table.costEffect} is null or ${inList(table.kind, INSTRUCTION_KINDS)})`,
    ),
    ...grtPolicies(table, CORRESPONDENCE_RECORD_TYPE),
    ...grtCopyReadsOnlyPolicies(table, { type: CORRESPONDENCE_RECORD_TYPE, id: table.id }),
  ],
).enableRLS();
