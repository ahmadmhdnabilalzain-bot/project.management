import { sql } from 'drizzle-orm';
import {
  check,
  date,
  foreignKey,
  index,
  integer,
  pgPolicy,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { actorForeignKeys } from '../../../platform/database/schema/actor-keys.js';
import { actorColumns, inList, tenantIdColumn } from '../../../platform/database/schema/common.js';
import { currentPartyOrgId } from '../../../platform/database/schema/current-scope.js';
import { organisations } from '../../../platform/database/schema/organisations.js';
import { projects } from '../../../platform/database/schema/projects.js';
import { tenants } from '../../../platform/database/schema/tenants.js';
import { users } from '../../../platform/database/schema/users.js';
import { APP_ROLE } from '../../../platform/grants/grant-roles.js';
import {
  grtChildPolicies,
  grtCopyReadsOnlyPolicies,
  grtPolicies,
} from '../../../platform/grants/grt-table.js';
import { HAND_OFF_TRIGGERS, TRANSMITTAL_PURPOSES } from './domain/hand-off.js';

/**
 * Transmittals (design 02 §2.8), class GRT: the sending company holds the record and each company it
 * is addressed to reads it, and nobody else. No money column, ever.
 */
export const TRANSMITTAL_RECORD_TYPE = 'transmittal';

export const TRANSMITTAL_ORIGINS = ['automatic', 'from_list', 'manual'] as const;
export const TRANSMITTAL_STATES = ['draft', 'issued', 'void'] as const;

export const transmittals = pgTable(
  'transmittals',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: tenantIdColumn(),
    projectId: uuid('project_id').notNull(),
    /** The company that sends. */
    ownerOrgId: uuid('owner_org_id').notNull(),
    rowVersion: integer('row_version').notNull().default(1),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    ...actorColumns(),
    /** From `NumberingService` when it is issued. */
    ref: text('ref'),
    purpose: text('purpose').notNull(),
    state: text('state').notNull().default('draft'),
    origin: text('origin').notNull(),
    trigger: text('trigger'),
    recipientOrgId: uuid('recipient_org_id'),
    /** Ids of what was handed over; no foreign key to another module's rows (ADR-0014 D1). */
    workflowStepId: uuid('workflow_step_id'),
    submittalRevisionId: uuid('submittal_revision_id'),
    drawingRevisionId: uuid('drawing_revision_id'),
    /** One transmittal for one hand-off, however often it is asked for (`autoKeyOf`). */
    autoKey: text('auto_key'),
    correctsTransmittalId: uuid('corrects_transmittal_id'),
    responseRequiredBy: date('response_required_by'),
    issuedAt: timestamp('issued_at', { withTimezone: true }),
    issuedBy: uuid('issued_by'),
  },
  (table) => [
    foreignKey({
      name: 'transmittals_project_fk',
      columns: [table.tenantId, table.projectId],
      foreignColumns: [projects.tenantId, projects.id],
    }),
    foreignKey({
      name: 'transmittals_owner_org_fk',
      columns: [table.tenantId, table.ownerOrgId],
      foreignColumns: [organisations.tenantId, organisations.id],
    }),
    foreignKey({
      name: 'transmittals_recipient_org_fk',
      columns: [table.tenantId, table.recipientOrgId],
      foreignColumns: [organisations.tenantId, organisations.id],
    }),
    foreignKey({
      name: 'transmittals_corrects_fk',
      columns: [table.tenantId, table.projectId, table.correctsTransmittalId],
      foreignColumns: [table.tenantId, table.projectId, table.id],
    }),
    foreignKey({
      name: 'transmittals_issued_by_fk',
      columns: [table.tenantId, table.issuedBy],
      foreignColumns: [users.tenantId, users.id],
    }),
    ...actorForeignKeys(table, 'transmittals'),
    unique('transmittals_tenant_project_id_uq').on(table.tenantId, table.projectId, table.id),
    uniqueIndex('transmittals_ref_uq')
      .on(table.tenantId, table.projectId, table.ref)
      .where(sql`${table.ref} is not null`),
    unique('transmittals_auto_key_uq').on(table.tenantId, table.projectId, table.autoKey),
    index('transmittals_register_idx').on(
      table.tenantId,
      table.projectId,
      table.createdAt,
      table.id,
    ),
    check('transmittals_row_version_positive', sql`${table.rowVersion} >= 1`),
    check('transmittals_purpose_valid', inList(table.purpose, TRANSMITTAL_PURPOSES)),
    check('transmittals_state_valid', inList(table.state, TRANSMITTAL_STATES)),
    check('transmittals_origin_valid', inList(table.origin, TRANSMITTAL_ORIGINS)),
    check('transmittals_trigger_valid', inList(table.trigger, HAND_OFF_TRIGGERS)),
    check(
      'transmittals_automatic_complete',
      sql`${table.origin} <> 'automatic' or (${table.trigger} is not null
        and ${table.recipientOrgId} is not null and ${table.autoKey} is not null
        and ${table.state} = 'issued')`,
    ),
    check(
      'transmittals_by_hand_names_no_hand_off',
      sql`${table.origin} = 'automatic' or (${table.trigger} is null
        and ${table.recipientOrgId} is null and ${table.autoKey} is null)`,
    ),
    // RULINGS §14: no transmittal to itself.
    check('transmittals_other_company', sql`${table.recipientOrgId} <> ${table.ownerOrgId}`),
    check(
      'transmittals_issued_complete',
      sql`(${table.state} = 'draft') = (${table.issuedAt} is null)
        and (${table.issuedAt} is null) = (${table.ref} is null)`,
    ),
    // Written in the sender's name, by the sender: the company addressed reads it and no more.
    pgPolicy('transmittal_written_by_sender', {
      as: 'restrictive',
      for: 'insert',
      to: APP_ROLE,
      withCheck: sql`${table.ownerOrgId} = ${currentPartyOrgId}`,
    }),
    pgPolicy('transmittal_changed_by_sender', {
      as: 'restrictive',
      for: 'update',
      to: APP_ROLE,
      using: sql`true`,
      withCheck: sql`${table.ownerOrgId} = ${currentPartyOrgId}`,
    }),
    ...grtPolicies(table, TRANSMITTAL_RECORD_TYPE),
    ...grtCopyReadsOnlyPolicies(table, { type: TRANSMITTAL_RECORD_TYPE, id: table.id }),
  ],
).enableRLS();

/** Exactly the versions sent: parts of the transmittal, never changed. */
export const transmittalItems = pgTable(
  'transmittal_items',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    projectId: uuid('project_id').notNull(),
    transmittalId: uuid('transmittal_id').notNull(),
    recordType: text('record_type').notNull(),
    recordId: uuid('record_id').notNull(),
    documentVersionId: uuid('document_version_id').notNull(),
    revisionRef: text('revision_ref'),
    fileSha256: text('file_sha256').notNull(),
  },
  (table) => [
    index('transmittal_items_transmittal_idx').on(table.tenantId, table.transmittalId),
    unique('transmittal_items_version_uq').on(
      table.tenantId,
      table.transmittalId,
      table.documentVersionId,
    ),
    foreignKey({
      name: 'transmittal_items_transmittal_fk',
      columns: [table.tenantId, table.projectId, table.transmittalId],
      foreignColumns: [transmittals.tenantId, transmittals.projectId, transmittals.id],
    }),
    check('transmittal_items_sha256_valid', sql`${table.fileSha256} ~ '^[0-9a-f]{64}$'`),
    ...grtChildPolicies({ ...table, parentId: table.transmittalId }, TRANSMITTAL_RECORD_TYPE),
    ...grtCopyReadsOnlyPolicies(table, {
      type: TRANSMITTAL_RECORD_TYPE,
      id: table.transmittalId,
    }),
  ],
).enableRLS();

/** Who a transmittal is addressed to, and when each saw it. The receipt times are written once. */
export const transmittalRecipients = pgTable(
  'transmittal_recipients',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    projectId: uuid('project_id').notNull(),
    transmittalId: uuid('transmittal_id').notNull(),
    participantId: uuid('participant_id').notNull(),
    orgId: uuid('org_id').notNull(),
    kind: text('kind').notNull(),
    sentAt: timestamp('sent_at', { withTimezone: true }),
    deliveredAt: timestamp('delivered_at', { withTimezone: true }),
    firstViewedAt: timestamp('first_viewed_at', { withTimezone: true }),
    acknowledgedAt: timestamp('acknowledged_at', { withTimezone: true }),
    acknowledgedBy: uuid('acknowledged_by'),
  },
  (table) => [
    index('transmittal_recipients_transmittal_idx').on(table.tenantId, table.transmittalId),
    unique('transmittal_recipients_once_uq').on(
      table.tenantId,
      table.transmittalId,
      table.participantId,
    ),
    foreignKey({
      name: 'transmittal_recipients_transmittal_fk',
      columns: [table.tenantId, table.projectId, table.transmittalId],
      foreignColumns: [transmittals.tenantId, transmittals.projectId, transmittals.id],
    }),
    foreignKey({
      name: 'transmittal_recipients_org_fk',
      columns: [table.tenantId, table.orgId],
      foreignColumns: [organisations.tenantId, organisations.id],
    }),
    foreignKey({
      name: 'transmittal_recipients_acknowledged_by_fk',
      columns: [table.tenantId, table.acknowledgedBy],
      foreignColumns: [users.tenantId, users.id],
    }),
    check('transmittal_recipients_kind_valid', sql`${table.kind} in ('to', 'cc')`),
    check(
      'transmittal_recipients_acknowledged_complete',
      sql`(${table.acknowledgedAt} is null) = (${table.acknowledgedBy} is null)`,
    ),
    // A new recipient has seen and acknowledged nothing.
    pgPolicy('transmittal_recipient_starts_unread', {
      as: 'restrictive',
      for: 'insert',
      to: APP_ROLE,
      withCheck: sql`${table.firstViewedAt} is null and ${table.acknowledgedAt} is null
        and ${table.acknowledgedBy} is null`,
    }),
    // Only the company addressed writes its own receipt.
    pgPolicy('transmittal_receipt_of_the_recipient', {
      as: 'restrictive',
      for: 'update',
      to: APP_ROLE,
      using: sql`true`,
      withCheck: sql`${table.orgId} = ${currentPartyOrgId}`,
    }),
    ...grtChildPolicies({ ...table, parentId: table.transmittalId }, TRANSMITTAL_RECORD_TYPE),
    ...grtCopyReadsOnlyPolicies(table, {
      type: TRANSMITTAL_RECORD_TYPE,
      id: table.transmittalId,
    }),
  ],
).enableRLS();
