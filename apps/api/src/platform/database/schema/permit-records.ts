import { HSE_LIMIT_KEYS } from '@pm/contracts';
import { sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
  bigint,
  boolean,
  check,
  date,
  foreignKey,
  index,
  integer,
  numeric,
  pgPolicy,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { inList, tenantIdColumn } from './common.js';
import { currentPartyOrgId } from './current-scope.js';
import { organisations } from './organisations.js';
import { ptwPermits, type Scoped, tenantProjectScope } from './permits.js';
import { projects } from './projects.js';

/** What hangs on a permit (see `permits.ts`), and the project's gas test limits. */
const instant = (name: string) => timestamp(name, { withTimezone: true });

const permitKey = (table: Scoped & { readonly permitId: AnyPgColumn }, name: string) =>
  foreignKey({
    name,
    columns: [table.tenantId, table.projectId, table.permitId],
    foreignColumns: [ptwPermits.tenantId, ptwPermits.projectId, ptwPermits.id],
  }).onDelete('restrict');

const partColumns = () => ({
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: tenantIdColumn(),
  projectId: uuid('project_id').notNull(),
  permitId: uuid('permit_id').notNull(),
});

export const ptwTeamMembers = pgTable(
  'ptw_team_members',
  {
    ...partColumns(),
    ownerOrgId: uuid('owner_org_id').notNull(),
    workerId: uuid('worker_id'),
    userId: uuid('user_id'),
    employerOrgId: uuid('employer_org_id').notNull(),
    role: text('role').notNull(),
  },
  (table) => [
    // The row's owner is the permit's owner: a team is never filed under another company.
    foreignKey({
      name: 'ptw_team_members_permit_fk',
      columns: [table.tenantId, table.projectId, table.permitId, table.ownerOrgId],
      foreignColumns: [
        ptwPermits.tenantId,
        ptwPermits.projectId,
        ptwPermits.id,
        ptwPermits.ownerOrgId,
      ],
    }).onDelete('restrict'),
    foreignKey({
      name: 'ptw_team_members_employer_fk',
      columns: [table.tenantId, table.employerOrgId],
      foreignColumns: [organisations.tenantId, organisations.id],
    }).onDelete('restrict'),
    uniqueIndex('ptw_team_members_worker_uq')
      .on(table.tenantId, table.permitId, table.workerId, table.role)
      .where(sql`worker_id is not null`),
    uniqueIndex('ptw_team_members_user_uq')
      .on(table.tenantId, table.permitId, table.userId, table.role)
      .where(sql`user_id is not null`),
    index('ptw_team_members_permit_idx').on(table.tenantId, table.permitId),
    check('ptw_team_members_one_person', sql`num_nonnulls(${table.workerId}, ${table.userId}) = 1`),
    tenantProjectScope(table),
    pgPolicy('prv_owner_org', {
      as: 'restrictive',
      for: 'all',
      to: 'pm_app',
      using: sql`${table.ownerOrgId} = ${currentPartyOrgId}`,
      withCheck: sql`${table.ownerOrgId} = ${currentPartyOrgId}`,
    }),
  ],
).enableRLS();

export const ptwReadings = pgTable(
  'ptw_readings',
  {
    ...partColumns(),
    kind: text('kind').notNull(),
    value: numeric('value', { precision: 10, scale: 3, mode: 'number' }),
    instrumentRef: text('instrument_ref'),
    /** Judged by the server against the project's limit at the time of the reading. */
    withinLimit: boolean('within_limit').notNull(),
    takenBy: uuid('taken_by').notNull(),
    takenAt: instant('taken_at').notNull(),
  },
  (table) => [
    permitKey(table, 'ptw_readings_permit_fk'),
    index('ptw_readings_permit_idx').on(table.tenantId, table.permitId, table.takenAt),
    tenantProjectScope(table),
  ],
).enableRLS();

export const ptwChecks = pgTable(
  'ptw_checks',
  {
    ...partColumns(),
    runNo: integer('run_no').notNull(),
    phase: text('phase').notNull(),
    checkKey: text('check_key').notNull(),
    passed: boolean('passed').notNull(),
    detail: text('detail').notNull(),
    typeVersion: integer('type_version').notNull(),
    evaluatedAt: instant('evaluated_at').notNull(),
  },
  (table) => [
    permitKey(table, 'ptw_checks_permit_fk'),
    unique('ptw_checks_run_uq').on(table.tenantId, table.permitId, table.runNo, table.checkKey),
    tenantProjectScope(table),
  ],
).enableRLS();

export const ptwRenewals = pgTable(
  'ptw_renewals',
  {
    ...partColumns(),
    /** The Dubai calendar day on which it was renewed. */
    renewalDate: date('renewal_date').notNull(),
    periodStart: instant('period_start').notNull(),
    validTo: instant('valid_to').notNull(),
    /** Who asked for it; somebody else approved. */
    requestedBy: uuid('requested_by').notNull(),
    renewedBy: uuid('renewed_by').notNull(),
    renewedAt: instant('renewed_at').notNull(),
  },
  (table) => [
    permitKey(table, 'ptw_renewals_permit_fk'),
    unique('ptw_renewals_day_uq').on(table.tenantId, table.permitId, table.renewalDate),
    check('ptw_renewals_window_ordered', sql`${table.validTo} > ${table.periodStart}`),
    check('ptw_renewals_second_person', sql`${table.requestedBy} <> ${table.renewedBy}`),
    tenantProjectScope(table),
  ],
).enableRLS();

export const ptwConflictAcks = pgTable(
  'ptw_conflict_acks',
  {
    ...partColumns(),
    conflictingPermitId: uuid('conflicting_permit_id').notNull(),
    reason: text('reason').notNull(),
    acknowledgedBy: uuid('acknowledged_by').notNull(),
    acknowledgedAt: instant('acknowledged_at').notNull(),
  },
  (table) => [
    permitKey(table, 'ptw_conflict_acks_permit_fk'),
    // Appended: an overlap is accepted again after either permit changed.
    index('ptw_conflict_acks_permit_idx').on(table.tenantId, table.permitId),
    tenantProjectScope(table),
  ],
).enableRLS();

export const ptwStatusHistory = pgTable(
  'ptw_status_history',
  {
    ...partColumns(),
    seq: bigint('seq', { mode: 'number' }).generatedAlwaysAsIdentity(),
    fromStatus: text('from_status'),
    toStatus: text('to_status').notNull(),
    cause: text('cause').notNull(),
    byUser: uuid('by_user'),
    at: instant('at').notNull(),
  },
  (table) => [
    permitKey(table, 'ptw_status_history_permit_fk'),
    index('ptw_status_history_permit_idx').on(table.tenantId, table.permitId, table.seq),
    check('ptw_status_history_cause_valid', sql`${table.cause} in ('user', 'expiry')`),
    check(
      'ptw_status_history_actor',
      sql`(${table.cause} = 'user') = (${table.byUser} is not null)`,
    ),
    tenantProjectScope(table),
  ],
).enableRLS();

export const projectHseLimits = pgTable(
  'project_hse_limits',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: tenantIdColumn(),
    projectId: uuid('project_id').notNull(),
    /** Null: the project’s limit. A company: its stricter limit for its own permits. */
    ownerOrgId: uuid('owner_org_id'),
    limitKey: text('limit_key').notNull(),
    value: numeric('value', { precision: 10, scale: 3, mode: 'number' }).notNull(),
    sourceNote: text('source_note').notNull(),
    setBy: uuid('set_by').notNull(),
    setAt: instant('set_at').notNull(),
  },
  (table) => [
    unique('project_hse_limits_key_uq')
      .on(table.tenantId, table.projectId, table.limitKey, table.ownerOrgId)
      .nullsNotDistinct(),
    foreignKey({
      name: 'project_hse_limits_owner_fk',
      columns: [table.tenantId, table.ownerOrgId],
      foreignColumns: [organisations.tenantId, organisations.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'project_hse_limits_project_fk',
      columns: [table.tenantId, table.projectId],
      foreignColumns: [projects.tenantId, projects.id],
    }).onDelete('restrict'),
    check('project_hse_limits_key_valid', inList(table.limitKey, HSE_LIMIT_KEYS)),
    tenantProjectScope(table),
  ],
).enableRLS();
