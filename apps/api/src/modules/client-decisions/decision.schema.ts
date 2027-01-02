import {
  DECISION_CATEGORIES,
  DECISION_DUE_BASES,
  DECISION_DUE_REASONS,
  DECISION_EFFECT_AREAS,
  DECISION_RESPONSE_KINDS,
  DECISION_SOURCE_KINDS,
  DECISION_STATES,
  MAX_DECISION_LEAD_TIME_DAYS,
  MAX_SLIP_DAYS_PER_DAY_LATE,
} from '@pm/contracts';
import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  numeric,
  pgPolicy,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { actorForeignKeys } from '../../platform/database/schema/actor-keys.js';
import { actorColumns, inList, tenantIdColumn } from '../../platform/database/schema/common.js';
import { organisations } from '../../platform/database/schema/organisations.js';
import { locationNodes, wbsNodes } from '../../platform/database/schema/project-structure.js';
import { projects } from '../../platform/database/schema/projects.js';
import { grtCopyReadsOnlyPolicies, grtPolicies } from '../../platform/grants/grt-table.js';
import type { SentContent } from './decision.sent-version.js';

/**
 * The client decisions and selections log (design §2), class GRT: only the companies holding a
 * grant on a decision see it. No money column, ever: `has_cost_if_late` is the whole cost fact.
 */
export const DECISION_RECORD_TYPE = 'client_decision';
/** The history entries that say a decision went out, with what it held at that moment. */
export const SENDING_UPDATE_KINDS = ['submitted', 'resubmitted'] as const;

export const clientDecisions = pgTable(
  'client_decisions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: tenantIdColumn(),
    projectId: uuid('project_id').notNull(),
    /** The company that asks (`raised_by_org_id`). */
    ownerOrgId: uuid('owner_org_id').notNull(),
    raisedByParticipantId: uuid('raised_by_participant_id').notNull(),
    rowVersion: integer('row_version').notNull().default(1),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    ...actorColumns(),
    /** Given at submission; a number is never reused. */
    ref: text('ref'),
    titleEn: text('title_en'),
    titleAr: text('title_ar'),
    category: text('category').notNull(),
    responseKind: text('response_kind').notNull(),
    description: text('description'),
    lang: text('lang').notNull(),
    sourceKind: text('source_kind').notNull(),
    sourceRefId: uuid('source_ref_id'),
    affectedOrgId: uuid('affected_org_id').notNull(),
    addressedOrgId: uuid('addressed_org_id').notNull(),
    addressedRole: text('addressed_role'),
    wbsNodeId: uuid('wbs_node_id'),
    locationNodeId: uuid('location_node_id'),
    disciplineCode: text('discipline_code'),
    leadTimeWorkingDays: integer('lead_time_working_days'),
    dueOn: date('due_on').notNull(),
    dueBasis: text('due_basis').notNull(),
    dueReasonCode: text('due_reason_code'),
    baselineId: uuid('baseline_id'),
    activityPlannedStart: date('activity_planned_start'),
    effectAreas: text('effect_areas').array().notNull(),
    criticalToHandover: boolean('critical_to_handover').notNull().default(false),
    slipDaysPerDayLate: numeric('slip_days_per_day_late', {
      precision: 3,
      scale: 1,
      mode: 'number',
    })
      .notNull()
      .default(0),
    hasCostIfLate: boolean('has_cost_if_late').notNull().default(false),
    lateEffectText: text('late_effect_text'),
    lateEffectLang: text('late_effect_lang'),
    status: text('status').notNull().default('draft'),
    selectedOptionId: uuid('selected_option_id'),
    decisionNote: text('decision_note'),
    decisionNoteLang: text('decision_note_lang'),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    questionOpenSince: timestamp('question_open_since', { withTimezone: true }),
    /** The sending in which the one question was asked. */
    questionCycle: integer('question_cycle'),
    decidedByParticipantId: uuid('decided_by_participant_id'),
    decidedForOrgId: uuid('decided_for_org_id'),
    decidedLateWorkingDays: integer('decided_late_working_days'),
    overdueSince: timestamp('overdue_since', { withTimezone: true }),
    /** Plain ids of other modules' records: no foreign key across modules. */
    blockerId: uuid('blocker_id'),
    supersedesDecisionId: uuid('supersedes_decision_id'),
    supersededByDecisionId: uuid('superseded_by_decision_id'),
    workflowInstanceId: uuid('workflow_instance_id'),
    workflowCycle: integer('workflow_cycle'),
    /** What last went out: other companies read this while the decision is returned. */
    sentContent: jsonb('sent_content').$type<SentContent>(),
  },
  (table) => [
    foreignKey({
      name: 'client_decisions_project_fk',
      columns: [table.tenantId, table.projectId],
      foreignColumns: [projects.tenantId, projects.id],
    }),
    foreignKey({
      name: 'client_decisions_owner_org_fk',
      columns: [table.tenantId, table.ownerOrgId],
      foreignColumns: [organisations.tenantId, organisations.id],
    }),
    foreignKey({
      name: 'client_decisions_affected_org_fk',
      columns: [table.tenantId, table.affectedOrgId],
      foreignColumns: [organisations.tenantId, organisations.id],
    }),
    foreignKey({
      name: 'client_decisions_addressed_org_fk',
      columns: [table.tenantId, table.addressedOrgId],
      foreignColumns: [organisations.tenantId, organisations.id],
    }),
    foreignKey({
      name: 'client_decisions_wbs_fk',
      columns: [table.tenantId, table.projectId, table.wbsNodeId],
      foreignColumns: [wbsNodes.tenantId, wbsNodes.projectId, wbsNodes.id],
    }),
    foreignKey({
      name: 'client_decisions_location_fk',
      columns: [table.tenantId, table.projectId, table.locationNodeId],
      foreignColumns: [locationNodes.tenantId, locationNodes.projectId, locationNodes.id],
    }),
    foreignKey({
      name: 'client_decisions_supersedes_fk',
      columns: [table.tenantId, table.projectId, table.supersedesDecisionId],
      foreignColumns: [table.tenantId, table.projectId, table.id],
    }),
    foreignKey({
      name: 'client_decisions_superseded_by_fk',
      columns: [table.tenantId, table.projectId, table.supersededByDecisionId],
      foreignColumns: [table.tenantId, table.projectId, table.id],
    }),
    ...actorForeignKeys(table, 'client_decisions'),
    unique('client_decisions_tenant_project_id_uq').on(table.tenantId, table.projectId, table.id),
    uniqueIndex('client_decisions_ref_uq')
      .on(table.tenantId, table.projectId, table.ref)
      .where(sql`${table.ref} is not null`),
    index('client_decisions_log_idx').on(table.tenantId, table.projectId, table.dueOn, table.id),
    index('client_decisions_status_idx').on(
      table.tenantId,
      table.projectId,
      table.status,
      table.dueOn,
    ),
    index('client_decisions_addressed_idx').on(
      table.tenantId,
      table.projectId,
      table.addressedOrgId,
      table.status,
    ),
    index('client_decisions_affected_idx').on(
      table.tenantId,
      table.projectId,
      table.affectedOrgId,
      table.status,
    ),
    index('client_decisions_overdue_idx')
      .on(table.tenantId, table.projectId, table.overdueSince)
      .where(sql`${table.overdueSince} is not null`),
    check('client_decisions_row_version_positive', sql`${table.rowVersion} >= 1`),
    check(
      'client_decisions_title_present',
      sql`coalesce(btrim(${table.titleEn}), '') <> '' or coalesce(btrim(${table.titleAr}), '') <> ''`,
    ),
    check('client_decisions_category_valid', inList(table.category, DECISION_CATEGORIES)),
    check('client_decisions_response_valid', inList(table.responseKind, DECISION_RESPONSE_KINDS)),
    check('client_decisions_source_valid', inList(table.sourceKind, DECISION_SOURCE_KINDS)),
    check(
      'client_decisions_source_named',
      sql`${table.sourceKind} = 'manual' or ${table.sourceRefId} is not null`,
    ),
    check('client_decisions_lang_valid', sql`${table.lang} in ('en', 'ar')`),
    check('client_decisions_other_company', sql`${table.addressedOrgId} <> ${table.affectedOrgId}`),
    check(
      'client_decisions_lead_time_valid',
      sql`${table.leadTimeWorkingDays} between 0 and ${sql.raw(String(MAX_DECISION_LEAD_TIME_DAYS))}`,
    ),
    check('client_decisions_due_basis_valid', inList(table.dueBasis, DECISION_DUE_BASES)),
    check('client_decisions_due_reason_valid', inList(table.dueReasonCode, DECISION_DUE_REASONS)),
    check(
      'client_decisions_manual_date_explained',
      sql`${table.dueBasis} <> 'manual' or ${table.dueReasonCode} is not null`,
    ),
    check(
      'client_decisions_effects_valid',
      sql`${table.effectAreas} <@ array[${sql.raw(
        DECISION_EFFECT_AREAS.map((area) => `'${area}'`).join(', '),
      )}]::text[]`,
    ),
    check(
      'client_decisions_slip_valid',
      sql`${table.slipDaysPerDayLate} between 0 and ${sql.raw(String(MAX_SLIP_DAYS_PER_DAY_LATE))}
        and (${table.criticalToHandover} or ${table.slipDaysPerDayLate} = 0)`,
    ),
    check('client_decisions_status_valid', inList(table.status, DECISION_STATES)),
    check(
      'client_decisions_decided_complete',
      sql`${table.status} <> 'decided'
        or (${table.responseKind} = 'choice' and ${table.selectedOptionId} is not null)
        or (${table.responseKind} = 'answer' and ${table.decisionNote} is not null)`,
    ),
    // The reminder job lists the decisions that are awaited, across companies.
    pgPolicy('decision_awaited_for_tick', {
      for: 'select',
      to: 'pm_timer',
      using: sql`${table.status} = 'open'`,
    }),
    ...grtPolicies(table, DECISION_RECORD_TYPE),
    ...grtCopyReadsOnlyPolicies(table, { type: DECISION_RECORD_TYPE, id: table.id }),
  ],
).enableRLS();
