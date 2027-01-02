import {
  DECISION_FILE_ROLES,
  DECISION_LINK_KINDS,
  DECISION_LINK_RELATIONS,
  DECISION_SETTING_DEFAULTS,
  DECISION_UPDATE_KINDS,
  MAX_DECISION_OPTIONS,
} from '@pm/contracts';
import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  date,
  foreignKey,
  index,
  integer,
  pgPolicy,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { grtAttachments } from '../../platform/database/schema/attachments.js';
import { inList, tenantIdColumn } from '../../platform/database/schema/common.js';
import { currentProjectId } from '../../platform/database/schema/current-scope.js';
import { currentTenantId } from '../../platform/database/schema/current-tenant.js';
import { projects } from '../../platform/database/schema/projects.js';
import { tenants } from '../../platform/database/schema/tenants.js';
import { users } from '../../platform/database/schema/users.js';
import { grtChildPolicies, grtCopyReadsOnlyPolicies } from '../../platform/grants/grt-table.js';

/**
 * The client decisions and selections log (design §2), class GRT: only the companies holding a
 * grant on a decision see it. No money column, ever: `has_cost_if_late` is the whole cost fact.
 */
import { clientDecisions, DECISION_RECORD_TYPE } from './decision.schema.js';

/** The parts of a decision (class GRT children), its history and the project's defaults. */
const createdColumns = () => ({
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  createdBy: uuid('created_by').notNull(),
});

/** What every part of a decision carries, its policies read and its keys use. */
const partColumns = () => ({
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => tenants.id, { onDelete: 'restrict' }),
  projectId: uuid('project_id').notNull(),
  decisionId: uuid('decision_id').notNull(),
});

export const clientDecisionOptions = pgTable(
  'client_decision_options',
  {
    ...partColumns(),
    optionNo: integer('option_no').notNull(),
    labelEn: text('label_en'),
    labelAr: text('label_ar'),
    description: text('description'),
    lang: text('lang').notNull(),
    recommended: boolean('recommended').notNull().default(false),
    ...createdColumns(),
  },
  (table) => [
    unique('client_decision_options_decision_id_uq').on(table.tenantId, table.decisionId, table.id),
    foreignKey({
      name: 'client_decision_options_decision_fk',
      columns: [table.tenantId, table.projectId, table.decisionId],
      foreignColumns: [clientDecisions.tenantId, clientDecisions.projectId, clientDecisions.id],
    }),
    foreignKey({
      name: 'client_decision_options_created_by_fk',
      columns: [table.tenantId, table.createdBy],
      foreignColumns: [users.tenantId, users.id],
    }),
    unique('client_decision_options_no_uq').on(table.tenantId, table.decisionId, table.optionNo),
    uniqueIndex('client_decision_options_recommended_uq')
      .on(table.tenantId, table.decisionId)
      .where(sql`${table.recommended}`),
    check(
      'client_decision_options_no_valid',
      sql`${table.optionNo} between 1 and ${sql.raw(String(MAX_DECISION_OPTIONS))}`,
    ),
    check(
      'client_decision_options_label_present',
      sql`coalesce(btrim(${table.labelEn}), '') <> '' or coalesce(btrim(${table.labelAr}), '') <> ''`,
    ),
    check('client_decision_options_lang_valid', sql`${table.lang} in ('en', 'ar')`),
    ...grtChildPolicies({ ...table, parentId: table.decisionId }, DECISION_RECORD_TYPE),
    ...grtCopyReadsOnlyPolicies(table, { type: DECISION_RECORD_TYPE, id: table.decisionId }),
  ],
).enableRLS();

export const clientDecisionLinks = pgTable(
  'client_decision_links',
  {
    ...partColumns(),
    linkedKind: text('linked_kind').notNull(),
    linkedId: uuid('linked_id').notNull(),
    relation: text('relation').notNull(),
    ...createdColumns(),
  },
  (table) => [
    foreignKey({
      name: 'client_decision_links_decision_fk',
      columns: [table.tenantId, table.projectId, table.decisionId],
      foreignColumns: [clientDecisions.tenantId, clientDecisions.projectId, clientDecisions.id],
    }),
    foreignKey({
      name: 'client_decision_links_created_by_fk',
      columns: [table.tenantId, table.createdBy],
      foreignColumns: [users.tenantId, users.id],
    }),
    unique('client_decision_links_once_uq').on(
      table.tenantId,
      table.decisionId,
      table.linkedKind,
      table.linkedId,
    ),
    check('client_decision_links_kind_valid', inList(table.linkedKind, DECISION_LINK_KINDS)),
    check('client_decision_links_relation_valid', inList(table.relation, DECISION_LINK_RELATIONS)),
    ...grtChildPolicies({ ...table, parentId: table.decisionId }, DECISION_RECORD_TYPE),
    ...grtCopyReadsOnlyPolicies(table, { type: DECISION_RECORD_TYPE, id: table.decisionId }),
  ],
).enableRLS();

/** The history. Append only: a trigger refuses every change. */
export const clientDecisionUpdates = pgTable(
  'client_decision_updates',
  {
    ...partColumns(),
    kind: text('kind').notNull(),
    dueOnBefore: date('due_on_before'),
    dueOnAfter: date('due_on_after'),
    reasonCode: text('reason_code'),
    body: text('body'),
    lang: text('lang'),
    /** The company that acted; null for the platform's own marks. */
    orgId: uuid('org_id'),
    actorId: uuid('actor_id'),
    at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: 'client_decision_updates_decision_fk',
      columns: [table.tenantId, table.projectId, table.decisionId],
      foreignColumns: [clientDecisions.tenantId, clientDecisions.projectId, clientDecisions.id],
    }),
    index('client_decision_updates_decision_idx').on(table.tenantId, table.decisionId, table.at),
    check('client_decision_updates_kind_valid', inList(table.kind, DECISION_UPDATE_KINDS)),
    check('client_decision_updates_lang_valid', sql`${table.lang} in ('en', 'ar')`),
    ...grtChildPolicies({ ...table, parentId: table.decisionId }, DECISION_RECORD_TYPE),
    ...grtCopyReadsOnlyPolicies(table, { type: DECISION_RECORD_TYPE, id: table.decisionId }),
  ],
).enableRLS();

/** A reminder that was sent: once for each decision, date and offset. */
export const clientDecisionReminders = pgTable(
  'client_decision_reminders',
  {
    ...partColumns(),
    dueOn: date('due_on').notNull(),
    offsetDays: integer('offset_days').notNull(),
    at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: 'client_decision_reminders_decision_fk',
      columns: [table.tenantId, table.projectId, table.decisionId],
      foreignColumns: [clientDecisions.tenantId, clientDecisions.projectId, clientDecisions.id],
    }),
    unique('client_decision_reminders_once_uq').on(
      table.tenantId,
      table.decisionId,
      table.dueOn,
      table.offsetDays,
    ),
    // The reminder job reads across companies what was sent, and no more.
    pgPolicy('decision_reminder_for_tick', { for: 'select', to: 'pm_timer', using: sql`true` }),
    ...grtChildPolicies({ ...table, parentId: table.decisionId }, DECISION_RECORD_TYPE),
    ...grtCopyReadsOnlyPolicies(table, { type: DECISION_RECORD_TYPE, id: table.decisionId }),
  ],
).enableRLS();

/** The role of each file of a decision (§2.8). A priced file never gets a row. */
export const clientDecisionFiles = pgTable(
  'client_decision_files',
  {
    ...partColumns(),
    attachmentId: uuid('attachment_id').notNull(),
    role: text('role').notNull(),
    optionId: uuid('option_id'),
    ...createdColumns(),
  },
  (table) => [
    foreignKey({
      name: 'client_decision_files_decision_fk',
      columns: [table.tenantId, table.projectId, table.decisionId],
      foreignColumns: [clientDecisions.tenantId, clientDecisions.projectId, clientDecisions.id],
    }),
    foreignKey({
      name: 'client_decision_files_attachment_fk',
      columns: [table.tenantId, table.decisionId, table.attachmentId],
      foreignColumns: [grtAttachments.tenantId, grtAttachments.recordId, grtAttachments.id],
    }),
    foreignKey({
      name: 'client_decision_files_option_fk',
      columns: [table.tenantId, table.decisionId, table.optionId],
      foreignColumns: [
        clientDecisionOptions.tenantId,
        clientDecisionOptions.decisionId,
        clientDecisionOptions.id,
      ],
    }),
    foreignKey({
      name: 'client_decision_files_created_by_fk',
      columns: [table.tenantId, table.createdBy],
      foreignColumns: [users.tenantId, users.id],
    }),
    unique('client_decision_files_once_uq').on(
      table.tenantId,
      table.decisionId,
      table.attachmentId,
    ),
    check('client_decision_files_role_valid', inList(table.role, DECISION_FILE_ROLES)),
    ...grtChildPolicies({ ...table, parentId: table.decisionId }, DECISION_RECORD_TYPE),
    ...grtCopyReadsOnlyPolicies(table, { type: DECISION_RECORD_TYPE, id: table.decisionId }),
  ],
).enableRLS();

const settingsScope = (table: { tenantId: unknown; projectId: unknown }) =>
  sql`${table.tenantId} = ${currentTenantId} and ${table.projectId} = ${currentProjectId}`;

/** Per-project defaults (§2.5). No row means the defaults of the contracts package. */
export const clientDecisionSettings = pgTable(
  'client_decision_settings',
  {
    tenantId: tenantIdColumn(),
    projectId: uuid('project_id').notNull(),
    defaultLeadTimeWorkingDays: integer('default_lead_time_working_days')
      .notNull()
      .default(DECISION_SETTING_DEFAULTS.defaultLeadTimeWorkingDays),
    minResponseWorkingDays: integer('min_response_working_days')
      .notNull()
      .default(DECISION_SETTING_DEFAULTS.minResponseWorkingDays),
    reminderOffsetsWorkingDays: integer('reminder_offsets_working_days')
      .array()
      .notNull()
      .default(sql.raw(`'{${DECISION_SETTING_DEFAULTS.reminderOffsetsWorkingDays.join(',')}}'`)),
  },
  (table) => [
    primaryKey({
      name: 'client_decision_settings_pk',
      columns: [table.tenantId, table.projectId],
    }),
    foreignKey({
      name: 'client_decision_settings_project_fk',
      columns: [table.tenantId, table.projectId],
      foreignColumns: [projects.tenantId, projects.id],
    }),
    pgPolicy('tenant_project_scope', {
      for: 'all',
      to: 'pm_app',
      using: settingsScope(table),
      withCheck: settingsScope(table),
    }),
  ],
).enableRLS();
