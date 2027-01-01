import { HSE_LIMIT_KEYS, PTW_STORED_STATUSES, PTW_TYPE_KEYS } from '@pm/contracts';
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
import { inList, tenantIdColumn } from './common.js';
import { currentPartyOrgId, currentProjectId } from './current-scope.js';
import { currentTenantId } from './current-tenant.js';
import { organisations } from './organisations.js';
import { locationNodes, wbsNodes } from './project-structure.js';
import { projects } from './projects.js';
import { users } from './users.js';

/**
 * Permits to work (design `docs/design/04-hse-core.md` §2.2). All tables are class WSH but the
 * team list, which names people and is PRV: only the company that holds the permit reads it. No
 * column holds money.
 */
const instant = (name: string) => timestamp(name, { withTimezone: true });

interface Scoped {
  readonly tenantId: AnyPgColumn;
  readonly projectId: AnyPgColumn;
}

const tenantProjectScope = (table: Scoped) => {
  const scope = sql`${table.tenantId} = ${currentTenantId} and ${table.projectId} = ${currentProjectId}`;
  return pgPolicy('tenant_project_scope', {
    for: 'all',
    to: 'pm_app',
    using: scope,
    withCheck: scope,
  });
};

export const ptwPermits = pgTable(
  'ptw_permits',
  {
    id: uuid('id').primaryKey(),
    tenantId: tenantIdColumn(),
    projectId: uuid('project_id').notNull(),
    ref: text('ref').notNull(),
    ownerOrgId: uuid('owner_org_id').notNull(),
    typeKey: text('type_key').notNull(),
    typeVersion: integer('type_version').notNull(),
    locationNodeId: uuid('location_node_id').notNull(),
    wbsNodeId: uuid('wbs_node_id').notNull(),
    description: text('description').notNull(),
    lang: text('lang').notNull(),
    validFrom: instant('valid_from').notNull(),
    validTo: instant('valid_to').notNull(),
    status: text('status').notNull().default('requested'),
    holderUserId: uuid('holder_user_id'),
    issuerUserId: uuid('issuer_user_id'),
    authoriserUserId: uuid('authoriser_user_id'),
    /** Attachment ids of this permit by the part they play (`PTW_FILE_ROLES`). */
    files: jsonb('files').$type<Record<string, string>>().notNull().default({}),
    inductionAttested: boolean('induction_attested').notNull().default(false),
    rejectedReason: text('rejected_reason'),
    suspendedReason: text('suspended_reason'),
    suspendedBy: uuid('suspended_by'),
    suspendedAt: instant('suspended_at'),
    handbackNote: text('handback_note'),
    closedBy: uuid('closed_by'),
    closedAt: instant('closed_at'),
    workflowInstanceId: uuid('workflow_instance_id'),
    createdBy: uuid('created_by').notNull(),
    updatedBy: uuid('updated_by'),
    createdAt: instant('created_at').notNull().defaultNow(),
    updatedAt: instant('updated_at').notNull().defaultNow(),
    rowVersion: integer('row_version').notNull().default(1),
  },
  (table) => [
    unique('ptw_permits_tenant_project_id_uq').on(table.tenantId, table.projectId, table.id),
    unique('ptw_permits_owner_uq').on(
      table.tenantId,
      table.projectId,
      table.id,
      table.ownerOrgId,
    ),
    unique('ptw_permits_ref_uq').on(table.tenantId, table.projectId, table.ref),
    index('ptw_permits_list_idx').on(table.tenantId, table.projectId, table.createdAt, table.id),
    index('ptw_permits_place_idx').on(
      table.tenantId,
      table.projectId,
      table.locationNodeId,
      table.status,
    ),
    index('ptw_permits_wbs_idx').on(table.tenantId, table.projectId, table.wbsNodeId),
    index('ptw_permits_end_idx')
      .on(table.validTo, table.id)
      .where(sql`status not in ('expired', 'closed')`),
    foreignKey({
      name: 'ptw_permits_project_fk',
      columns: [table.tenantId, table.projectId],
      foreignColumns: [projects.tenantId, projects.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'ptw_permits_owner_fk',
      columns: [table.tenantId, table.ownerOrgId],
      foreignColumns: [organisations.tenantId, organisations.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'ptw_permits_location_fk',
      columns: [table.tenantId, table.projectId, table.locationNodeId],
      foreignColumns: [locationNodes.tenantId, locationNodes.projectId, locationNodes.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'ptw_permits_wbs_fk',
      columns: [table.tenantId, table.projectId, table.wbsNodeId],
      foreignColumns: [wbsNodes.tenantId, wbsNodes.projectId, wbsNodes.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'ptw_permits_created_by_fk',
      columns: [table.tenantId, table.createdBy],
      foreignColumns: [users.tenantId, users.id],
    }),
    foreignKey({
      name: 'ptw_permits_holder_fk',
      columns: [table.tenantId, table.holderUserId],
      foreignColumns: [users.tenantId, users.id],
    }),
    foreignKey({
      name: 'ptw_permits_issuer_fk',
      columns: [table.tenantId, table.issuerUserId],
      foreignColumns: [users.tenantId, users.id],
    }),
    foreignKey({
      name: 'ptw_permits_authoriser_fk',
      columns: [table.tenantId, table.authoriserUserId],
      foreignColumns: [users.tenantId, users.id],
    }),
    check('ptw_permits_type_valid', inList(table.typeKey, PTW_TYPE_KEYS)),
    check('ptw_permits_status_valid', inList(table.status, PTW_STORED_STATUSES)),
    check('ptw_permits_lang_valid', sql`${table.lang} in ('en', 'ar')`),
    check('ptw_permits_window_ordered', sql`${table.validTo} > ${table.validFrom}`),
    // Four eyes (spec 04 §3.4): the issuer is not the holder, the authoriser is neither.
    check(
      'ptw_permits_issuer_is_not_holder',
      sql`${table.issuerUserId} is null or (${table.issuerUserId} is distinct from ${table.holderUserId} and ${table.issuerUserId} <> ${table.createdBy})`,
    ),
    check(
      'ptw_permits_authoriser_is_third',
      sql`${table.authoriserUserId} is null or (${table.authoriserUserId} is distinct from ${table.holderUserId} and ${table.authoriserUserId} is distinct from ${table.issuerUserId} and ${table.authoriserUserId} <> ${table.createdBy})`,
    ),
    check(
      'ptw_permits_suspension_whole',
      sql`num_nonnulls(${table.suspendedReason}, ${table.suspendedBy}, ${table.suspendedAt}) in (0, 3)`,
    ),
    check(
      'ptw_permits_closed_has_record',
      sql`(${table.status} = 'closed') = (num_nonnulls(${table.handbackNote}, ${table.closedBy}, ${table.closedAt}) = 3)`,
    ),
    // The expiry sweep lists the permits that ended, across companies, with ids and the end only.
    pgPolicy('ptw_expiry_for_tick', {
      for: 'select',
      to: 'pm_timer',
      using: sql`${table.status} not in ('expired', 'closed')`,
    }),
    tenantProjectScope(table),
  ],
).enableRLS();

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
    renewedBy: uuid('renewed_by').notNull(),
    renewedAt: instant('renewed_at').notNull(),
  },
  (table) => [
    permitKey(table, 'ptw_renewals_permit_fk'),
    unique('ptw_renewals_day_uq').on(table.tenantId, table.permitId, table.renewalDate),
    check('ptw_renewals_window_ordered', sql`${table.validTo} > ${table.periodStart}`),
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
    unique('ptw_conflict_acks_pair_uq').on(
      table.tenantId,
      table.permitId,
      table.conflictingPermitId,
    ),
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
    limitKey: text('limit_key').notNull(),
    value: numeric('value', { precision: 10, scale: 3, mode: 'number' }).notNull(),
    sourceNote: text('source_note').notNull(),
    setBy: uuid('set_by').notNull(),
    setAt: instant('set_at').notNull(),
  },
  (table) => [
    unique('project_hse_limits_key_uq').on(table.tenantId, table.projectId, table.limitKey),
    foreignKey({
      name: 'project_hse_limits_project_fk',
      columns: [table.tenantId, table.projectId],
      foreignColumns: [projects.tenantId, projects.id],
    }).onDelete('restrict'),
    check('project_hse_limits_key_valid', inList(table.limitKey, HSE_LIMIT_KEYS)),
    tenantProjectScope(table),
  ],
).enableRLS();
