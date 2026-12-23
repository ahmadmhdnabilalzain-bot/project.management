import { sql } from 'drizzle-orm';
import {
  boolean,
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
import {
  actorColumns,
  inList,
  tenantIdColumn,
  tenantPolicy,
} from '../../platform/database/schema/common.js';
import {
  currentPartyOrgId,
  currentProjectId,
} from '../../platform/database/schema/current-scope.js';
import { currentTenantId } from '../../platform/database/schema/current-tenant.js';
import { organisations } from '../../platform/database/schema/organisations.js';
import { projects } from '../../platform/database/schema/projects.js';
import { ASSIGNMENT_STATUSES, TRADE_STATUSES, WORKER_STATUSES } from './vocabulary.js';

/**
 * Who works on a project (design `docs/design/staff-and-company-documents.md` section 2.5 and
 * `docs/design/named-people-privacy.md`). `worker` and `project_person` name people, so both are
 * class PRV: only the organisation that holds the record reads them. That is the employer, or the
 * main contractor for a record-only employer (RULINGS §14); triggers in the migration enforce it.
 */

const pmApp = pgRole('pm_app').existing();
/** Owns the headcount function, which reads across holders and returns counts only. */
const pmRosterDefiner = pgRole('pm_roster_definer').existing();
/** Owns the function that makes attendance events; it reads who holds a worker, never a name. */
const pmGrantDefiner = pgRole('pm_grant_definer').existing();

const holderPolicy = (table: { readonly ownerOrgId: unknown }) =>
  pgPolicy('prv_owner_org', {
    as: 'restrictive',
    for: 'all',
    to: pmApp,
    using: sql`${table.ownerOrgId} = ${currentPartyOrgId}`,
    withCheck: sql`${table.ownerOrgId} = ${currentPartyOrgId}`,
  });

const envelope = () => ({
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  ...actorColumns(),
  /** Optimistic-concurrency counter, incremented by every update. */
  rowVersion: integer('row_version').notNull().default(1),
});

/** Site trades (spec 01 reference list, glossary C-15). A tenant's list; rows are retired, never deleted. */
export const trades = pgTable(
  'trade',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: tenantIdColumn(),
    code: text('code').notNull(),
    nameEn: text('name_en').notNull(),
    /** Draft Arabic until a native reader has reviewed it. */
    nameAr: text('name_ar').notNull(),
    status: text('status').notNull().default('active'),
    ...envelope(),
  },
  (table) => [
    unique('trade_tenant_code_unique').on(table.tenantId, table.code),
    unique('trade_tenant_id_unique').on(table.tenantId, table.id),
    check('trade_code_format', sql`${table.code} ~ '^[a-z][a-z0-9_]{0,63}$'`),
    check(
      'trade_names_length',
      sql`char_length(${table.nameEn}) between 1 and 200 and char_length(${table.nameAr}) between 1 and 200`,
    ),
    check('trade_status_valid', inList(table.status, TRADE_STATUSES)),
    tenantPolicy(table),
  ],
).enableRLS();

/**
 * The identity-light worker (design section 14): a name, an employer and a status. No wage and no
 * identity number. It belongs to an organisation, not to a project, so it has no project line.
 */
export const workers = pgTable(
  'worker',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: tenantIdColumn(),
    /** The organisation that holds the record. */
    ownerOrgId: uuid('owner_org_id').notNull(),
    employerOrgId: uuid('employer_org_id').notNull(),
    fullName: text('full_name').notNull(),
    status: text('status').notNull().default('active'),
    /** Demo marker (design section 2.1). */
    isSynthetic: boolean('is_synthetic').notNull().default(false),
    ...envelope(),
  },
  (table) => [
    // Lets an assignment prove that its holder and employer are the worker's.
    unique('worker_holder_employer_unique').on(
      table.tenantId,
      table.ownerOrgId,
      table.employerOrgId,
      table.id,
    ),
    index('worker_employer_idx').on(table.tenantId, table.employerOrgId),
    foreignKey({
      name: 'worker_owner_fk',
      columns: [table.tenantId, table.ownerOrgId],
      foreignColumns: [organisations.tenantId, organisations.id],
    }),
    foreignKey({
      name: 'worker_employer_fk',
      columns: [table.tenantId, table.employerOrgId],
      foreignColumns: [organisations.tenantId, organisations.id],
    }),
    check(
      'worker_full_name_valid',
      sql`char_length(${table.fullName}) <= 200 and length(btrim(${table.fullName})) > 0`,
    ),
    check('worker_status_valid', inList(table.status, WORKER_STATUSES)),
    pgPolicy('tenant_isolation', {
      for: 'all',
      to: pmApp,
      using: sql`${table.tenantId} = ${currentTenantId}`,
      withCheck: sql`${table.tenantId} = ${currentTenantId}`,
    }),
    holderPolicy(table),
    pgPolicy('roster_definer_read', {
      for: 'select',
      to: pmRosterDefiner,
      using: sql`${table.tenantId} = ${currentTenantId}`,
    }),
    pgPolicy('attendance_definer_read', {
      for: 'select',
      to: pmGrantDefiner,
      using: sql`${table.tenantId} = ${currentTenantId}`,
    }),
  ],
).enableRLS();

/** The R1 roster: this organisation has this worker on this project, in this trade. */
export const projectPeople = pgTable(
  'project_person',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: tenantIdColumn(),
    projectId: uuid('project_id').notNull(),
    ownerOrgId: uuid('owner_org_id').notNull(),
    employerOrgId: uuid('employer_org_id').notNull(),
    workerId: uuid('worker_id').notNull(),
    /** The trade on this project; counts by trade and company are made from it. */
    tradeId: uuid('trade_id').notNull(),
    fromDate: date('from_date').notNull(),
    toDate: date('to_date'),
    status: text('status').notNull().default('planned'),
    ...envelope(),
  },
  (table) => [
    // One open assignment per worker and project. Ended ones stay as history.
    uniqueIndex('project_person_open_unique')
      .on(table.tenantId, table.ownerOrgId, table.projectId, table.workerId)
      .where(sql`${table.status} <> 'ended'`),
    index('project_person_project_idx').on(table.tenantId, table.projectId, table.ownerOrgId),
    index('project_person_worker_idx').on(table.tenantId, table.ownerOrgId, table.workerId),
    foreignKey({
      name: 'project_person_project_fk',
      columns: [table.tenantId, table.projectId],
      foreignColumns: [projects.tenantId, projects.id],
    }),
    foreignKey({
      name: 'project_person_worker_fk',
      columns: [table.tenantId, table.ownerOrgId, table.employerOrgId, table.workerId],
      foreignColumns: [workers.tenantId, workers.ownerOrgId, workers.employerOrgId, workers.id],
    }),
    foreignKey({
      name: 'project_person_trade_fk',
      columns: [table.tenantId, table.tradeId],
      foreignColumns: [trades.tenantId, trades.id],
    }),
    check('project_person_status_valid', inList(table.status, ASSIGNMENT_STATUSES)),
    check(
      'project_person_dates_ordered',
      sql`${table.toDate} is null or ${table.toDate} >= ${table.fromDate}`,
    ),
    check(
      'project_person_ended_has_date',
      sql`${table.status} <> 'ended' or ${table.toDate} is not null`,
    ),
    pgPolicy('tenant_project_scope', {
      for: 'all',
      to: pmApp,
      using: sql`${table.tenantId} = ${currentTenantId} and ${table.projectId} = ${currentProjectId}`,
      withCheck: sql`${table.tenantId} = ${currentTenantId} and ${table.projectId} = ${currentProjectId}`,
    }),
    holderPolicy(table),
    pgPolicy('roster_definer_read', {
      for: 'select',
      to: pmRosterDefiner,
      using: sql`${table.tenantId} = ${currentTenantId} and ${table.projectId} = ${currentProjectId}`,
    }),
    pgPolicy('attendance_definer_read', {
      for: 'select',
      to: pmGrantDefiner,
      using: sql`${table.tenantId} = ${currentTenantId} and ${table.projectId} = ${currentProjectId}`,
    }),
  ],
).enableRLS();
