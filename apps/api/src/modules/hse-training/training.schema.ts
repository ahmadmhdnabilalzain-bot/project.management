import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  date,
  foreignKey,
  integer,
  type AnyPgColumn,
  pgPolicy,
  pgRole,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { inList, tenantIdColumn } from '../../platform/database/schema/common.js';
import {
  currentPartyOrgId,
  currentProjectId,
} from '../../platform/database/schema/current-scope.js';
import { currentTenantId } from '../../platform/database/schema/current-tenant.js';
import { locationNodes } from '../../platform/database/schema/project-structure.js';
import { grtPolicies } from '../../platform/grants/grt-table.js';
import {
  ASSURANCES,
  INDUCTION_RESULTS,
  LANGUAGES,
  RESULT_RECORD_TYPE,
  STATE_RECORD_TYPE,
  TALK_RECORD_TYPE,
  TALK_STATUSES,
} from './vocabulary.js';

const appRole = pgRole('pm_app').existing();

/**
 * Only the company that holds a row writes it. Reading is the class rule of the table: a WSH
 * session is the project's, a GRT row is the grantees'.
 */
function holderWrites(name: string, ownerOrgId: AnyPgColumn) {
  const own = sql`${ownerOrgId} = ${currentPartyOrgId}`;
  const policy = { as: 'restrictive', to: appRole } as const;
  return [
    pgPolicy(`${name}_holder_insert`, { ...policy, for: 'insert', withCheck: own }),
    // The row stays findable, so a refused update is an error and never a silent "0 rows".
    pgPolicy(`${name}_holder_update`, {
      ...policy,
      for: 'update',
      using: sql`true`,
      withCheck: own,
    }),
    pgPolicy(`${name}_holder_delete`, { ...policy, for: 'delete', using: own }),
  ];
}

/**
 * A row that names a worker is read by the company that holds the worker and by nobody else,
 * whatever grants exist (named-people privacy): the grant rule of the class is not the only lock.
 */
const holderReads = (name: string, ownerOrgId: AnyPgColumn) =>
  pgPolicy(`${name}_holder_read`, {
    as: 'restrictive',
    for: 'select',
    to: appRole,
    using: sql`${ownerOrgId} = ${currentPartyOrgId}`,
  });

const projectScope = (table: { tenantId: AnyPgColumn; projectId: AnyPgColumn }) => {
  const scope = sql`${table.tenantId} = ${currentTenantId} and ${table.projectId} = ${currentProjectId}`;
  return pgPolicy('tenant_project_scope', {
    as: 'permissive',
    for: 'all',
    to: appRole,
    using: scope,
    withCheck: scope,
  });
};

const keys = () => ({
  id: uuid('id').primaryKey(),
  tenantId: tenantIdColumn(),
  projectId: uuid('project_id').notNull(),
  ownerOrgId: uuid('owner_org_id').notNull(),
});

const sessionColumns = () => ({
  ...keys(),
  ref: text('ref').notNull(),
  language: text('language').notNull(),
  heldOn: date('held_on').notNull(),
  locationNodeId: uuid('location_node_id'),
  presenterUserId: uuid('presenter_user_id').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  rowVersion: integer('row_version').notNull().default(1),
});

/** The topic library of the installation. A new content version is a new row. */
export const tbtTopics = pgTable(
  'tbt_topics',
  {
    id: uuid('id').primaryKey(),
    tenantId: tenantIdColumn(),
    /** The company that added the topic; none for a shipped one. */
    ownerOrgId: uuid('owner_org_id'),
    title: text('title').notNull(),
    language: text('language').notNull(),
    contentVersion: integer('content_version').notNull(),
    createdBy: uuid('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => {
    const scope = sql`${table.tenantId} = ${currentTenantId}`;
    return [
      // Per company, so that a refusal tells nobody about another company's library.
      unique('tbt_topics_version_uq')
        .on(table.tenantId, table.ownerOrgId, table.title, table.language, table.contentVersion)
        .nullsNotDistinct(),
      unique('tbt_topics_tenant_id_uq').on(table.tenantId, table.id),
      check('tbt_topics_language_valid', inList(table.language, LANGUAGES)),
      pgPolicy('tenant_isolation', {
        as: 'permissive',
        for: 'all',
        to: appRole,
        using: scope,
        withCheck: scope,
      }),
    ];
  },
).enableRLS();

export const tbtSessions = pgTable(
  'tbt_sessions',
  {
    ...sessionColumns(),
    topicId: uuid('topic_id').notNull(),
    /** A count the service keeps: never a person. */
    attendeeCount: integer('attendee_count').notNull().default(0),
    status: text('status').notNull().default('planned'),
  },
  (table) => [
    foreignKey({
      name: 'tbt_sessions_topic_fk',
      columns: [table.tenantId, table.topicId],
      foreignColumns: [tbtTopics.tenantId, tbtTopics.id],
    }),
    foreignKey({
      name: 'tbt_sessions_location_fk',
      columns: [table.tenantId, table.projectId, table.locationNodeId],
      foreignColumns: [locationNodes.tenantId, locationNodes.projectId, locationNodes.id],
    }),
    unique('tbt_sessions_owner_uq').on(table.tenantId, table.projectId, table.id, table.ownerOrgId),
    check('tbt_sessions_status_valid', inList(table.status, TALK_STATUSES)),
    check('tbt_sessions_language_valid', inList(table.language, LANGUAGES)),
    projectScope(table),
    ...holderWrites('tbt_sessions', table.ownerOrgId),
  ],
).enableRLS();

export const inductionSessions = pgTable(
  'induction_sessions',
  {
    ...sessionColumns(),
    contentVersion: integer('content_version').notNull(),
    /** A count the service keeps: never a person. */
    resultCount: integer('result_count').notNull().default(0),
    /** A setting of the project, given when the session is planned: not a legal value. */
    validForDays: integer('valid_for_days').notNull(),
    status: text('status').notNull().default('planned'),
  },
  (table) => [
    foreignKey({
      name: 'induction_sessions_location_fk',
      columns: [table.tenantId, table.projectId, table.locationNodeId],
      foreignColumns: [locationNodes.tenantId, locationNodes.projectId, locationNodes.id],
    }),
    unique('induction_sessions_owner_uq').on(
      table.tenantId,
      table.projectId,
      table.id,
      table.ownerOrgId,
    ),
    check('induction_sessions_language_valid', inList(table.language, LANGUAGES)),
    check('induction_sessions_validity', sql`${table.validForDays} between 1 and 1825`),
    check('induction_sessions_status_valid', inList(table.status, TALK_STATUSES)),
    projectScope(table),
    ...holderWrites('induction_sessions', table.ownerOrgId),
  ],
).enableRLS();

/** One row a worker a talk. */
export const tbtAttendance = pgTable(
  'tbt_attendance',
  {
    ...keys(),
    sessionId: uuid('session_id').notNull(),
    workerId: uuid('worker_id').notNull(),
    employerOrgId: uuid('employer_org_id').notNull(),
    assurance: text('assurance').notNull().default('presenter_asserted'),
    recordedBy: uuid('recorded_by').notNull(),
    recordedAt: timestamp('recorded_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: 'tbt_attendance_session_fk',
      columns: [table.tenantId, table.projectId, table.sessionId, table.ownerOrgId],
      foreignColumns: [
        tbtSessions.tenantId,
        tbtSessions.projectId,
        tbtSessions.id,
        tbtSessions.ownerOrgId,
      ],
    }),
    unique('tbt_attendance_person_uq').on(table.tenantId, table.sessionId, table.workerId),
    unique('tbt_attendance_project_uq').on(table.tenantId, table.projectId, table.id),
    check('tbt_attendance_assurance_valid', inList(table.assurance, ASSURANCES)),
    ...grtPolicies(table, TALK_RECORD_TYPE),
    ...holderWrites('tbt_attendance', table.ownerOrgId),
    holderReads('tbt_attendance', table.ownerOrgId),
  ],
).enableRLS();

export const inductionResults = pgTable(
  'induction_results',
  {
    ...keys(),
    sessionId: uuid('session_id').notNull(),
    workerId: uuid('worker_id').notNull(),
    employerOrgId: uuid('employer_org_id').notNull(),
    result: text('result').notNull(),
    validUntil: date('valid_until'),
    /** The entry this one corrects, and why. An entry is never changed. */
    correctsId: uuid('corrects_id'),
    reason: text('reason'),
    assurance: text('assurance').notNull().default('presenter_asserted'),
    recordedBy: uuid('recorded_by').notNull(),
    recordedAt: timestamp('recorded_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: 'induction_results_session_fk',
      columns: [table.tenantId, table.projectId, table.sessionId, table.ownerOrgId],
      foreignColumns: [
        inductionSessions.tenantId,
        inductionSessions.projectId,
        inductionSessions.id,
        inductionSessions.ownerOrgId,
      ],
    }),
    uniqueIndex('induction_results_person_uq')
      .on(table.tenantId, table.sessionId, table.workerId)
      .where(sql`${table.correctsId} is null`),
    // An entry is corrected once; a second correction corrects the correction.
    uniqueIndex('induction_results_corrected_once_uq').on(table.tenantId, table.correctsId),
    unique('induction_results_entry_uq').on(
      table.tenantId,
      table.sessionId,
      table.workerId,
      table.id,
    ),
    // A correction is of the same worker in the same session.
    foreignKey({
      name: 'induction_results_corrects_fk',
      columns: [table.tenantId, table.sessionId, table.workerId, table.correctsId],
      foreignColumns: [table.tenantId, table.sessionId, table.workerId, table.id],
    }),
    check(
      'induction_results_correction_reason',
      sql`(${table.correctsId} is null) = (${table.reason} is null)`,
    ),
    unique('induction_results_project_uq').on(table.tenantId, table.projectId, table.id),
    check('induction_results_result_valid', inList(table.result, INDUCTION_RESULTS)),
    check('induction_results_assurance_valid', inList(table.assurance, ASSURANCES)),
    check(
      'induction_results_validity',
      sql`(${table.result} = 'passed') = (${table.validUntil} is not null)`,
    ),
    ...grtPolicies(table, RESULT_RECORD_TYPE),
    ...holderWrites('induction_results', table.ownerOrgId),
    holderReads('induction_results', table.ownerOrgId),
  ],
).enableRLS();

/**
 * Where a worker's induction stands on a project (staff design section 2.5). Filled only by the
 * consumer of `induction.status_changed`. A missing row means not inducted.
 */
export const personInductionStates = pgTable(
  'person_induction_state',
  {
    ...keys(),
    workerId: uuid('worker_id').notNull(),
    employerOrgId: uuid('employer_org_id').notNull(),
    ok: boolean('ok').notNull(),
    validUntil: date('valid_until'),
    computedAt: timestamp('computed_at', { withTimezone: true }).notNull().defaultNow(),
    rowVersion: integer('row_version').notNull().default(1),
  },
  (table) => [
    unique('person_induction_state_person_uq').on(table.tenantId, table.projectId, table.workerId),
    unique('person_induction_state_project_uq').on(table.tenantId, table.projectId, table.id),
    ...grtPolicies(table, STATE_RECORD_TYPE),
    ...holderWrites('person_induction_state', table.ownerOrgId),
    holderReads('person_induction_state', table.ownerOrgId),
  ],
).enableRLS();
